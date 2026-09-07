import { getStore } from "@netlify/blobs";
import {
  DEFAULT_TIME_ZONE,
  clean,
  discordId,
  inactiveClients,
  inactivityAlertMessages,
  partsInTimeZone,
  validTimeZone,
} from "../lib/discord-bot.mjs";

const WORKSPACE_STORE = "coachsbc-workspace";
const WORKSPACE_KEY = "shared/team-workspace-v2";
const INACTIVITY_LOG_KEY = "shared/discord-inactivity-alert-log-v1";
const DEFAULT_ALERT_DAYS = 3;
const DEFAULT_ALERT_HOUR = 10;

const env = key => clean(globalThis.Netlify?.env?.get?.(key) || process.env[key] || "", 4000);
const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function boundedInteger(value, fallback, minimum, maximum) {
  const raw = clean(value, 20);
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

export function inactivityCheckTiming(now = new Date(), timeZone = DEFAULT_TIME_ZONE, targetHour = DEFAULT_ALERT_HOUR) {
  const zone = validTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  const hour = boundedInteger(targetHour, DEFAULT_ALERT_HOUR, 0, 23);
  const parts = partsInTimeZone(new Date(now).getTime(), zone);
  const localDate = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  return { localDate, localHour: parts.hour, targetHour: hour, timeZone: zone, due: parts.hour >= hour };
}

async function postToDiscord(channelId, token, content) {
  const response = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
  });
  if (!response.ok) throw new Error(`Discord API returned ${response.status} while posting inactivity alerts.`);
}

async function runInactivityAlerts(now = new Date()) {
  const timeZone = env("COACH_TIME_ZONE") || DEFAULT_TIME_ZONE;
  const timing = inactivityCheckTiming(now, timeZone, env("DISCORD_INACTIVITY_ALERT_HOUR"));
  if (!timing.due) return { checked: false, reason: "before-alert-hour", ...timing };

  const store = getStore({ name: WORKSPACE_STORE, consistency: "strong" });
  const workspace = await store.get(WORKSPACE_KEY, { type: "json", consistency: "strong" });
  if (!workspace) throw new Error("The coaching workspace has not been synced yet.");
  const state = await store.getWithMetadata(INACTIVITY_LOG_KEY, { type: "json", consistency: "strong" });
  if (state?.data?.localDate === timing.localDate) return { checked: false, reason: "already-checked", ...timing };

  const days = boundedInteger(env("DISCORD_INACTIVITY_DAYS"), DEFAULT_ALERT_DAYS, 1, 365);
  const inactive = inactiveClients(workspace, now, days);
  const inactiveById = new Map(inactive.map(item => [item.client.id, item]));
  const alertMarkers = { ...(state?.data?.alertMarkers || {}) };
  for (const client of workspace.clients || []) {
    if (!client?.id || client.archivedAt) continue;
    if (!inactiveById.has(client.id)) delete alertMarkers[client.id];
  }
  const newlyInactive = inactive.filter(item => alertMarkers[item.client.id] !== item.activityKey);

  if (newlyInactive.length) {
    const token = env("DISCORD_BOT_TOKEN");
    const channelId = discordId(env("DISCORD_INACTIVITY_CHANNEL_ID") || env("DISCORD_AUDIT_CHANNEL_ID"));
    if (!token) throw new Error("DISCORD_BOT_TOKEN is not configured.");
    if (!channelId) throw new Error("Configure DISCORD_INACTIVITY_CHANNEL_ID or DISCORD_AUDIT_CHANNEL_ID.");
    for (const content of inactivityAlertMessages(newlyInactive)) await postToDiscord(channelId, token, content);
    newlyInactive.forEach(item => { alertMarkers[item.client.id] = item.activityKey; });
  }

  const nextState = {
    localDate: timing.localDate,
    checkedAt: now.toISOString(),
    thresholdDays: days,
    alertMarkers,
  };
  const condition = state?.etag ? { onlyIfMatch: state.etag } : { onlyIfNew: true };
  const write = await store.setJSON(INACTIVITY_LOG_KEY, nextState, condition);
  if (!write.modified) return { checked: false, reason: "concurrent-check", ...timing };
  return { checked: true, inactive: inactive.length, alerted: newlyInactive.length, thresholdDays: days, ...timing };
}

export default async () => {
  try {
    const result = await runInactivityAlerts(new Date());
    console.log("Discord inactivity alerts:", JSON.stringify(result));
    return json(result);
  } catch (error) {
    console.error("Discord inactivity alerts failed:", error?.message || error);
    return json({ checked: false, error: error?.message || "Inactivity alert check failed." }, 500);
  }
};

// Hourly UTC checks allow delivery at a stable local hour across DST changes.
export const config = { schedule: "0 * * * *" };
