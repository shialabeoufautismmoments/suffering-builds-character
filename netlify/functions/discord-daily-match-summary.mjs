import { getStore } from "@netlify/blobs";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_TIME_ZONE,
  clean,
  dailyMatchSummaryMessages,
  discordId,
  partsInTimeZone,
  validTimeZone,
} from "../lib/discord-bot.mjs";

const WORKSPACE_STORE = "coachsbc-workspace";
const WORKSPACE_KEY = "shared/team-workspace-v2";
const SUMMARY_LOG_KEY = "shared/discord-daily-match-summary-v1";
const DEFAULT_SUMMARY_HOUR = 9;

const env = key => clean(globalThis.Netlify?.env?.get?.(key) || process.env[key] || "", 4000);
const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { "Cache-Control": "no-store" },
});

function configuredHour(value) {
  const raw = clean(value, 10);
  if (!raw) return DEFAULT_SUMMARY_HOUR;
  const hour = Number(raw);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_SUMMARY_HOUR;
}

export function dailySummaryTiming(now = new Date(), timeZone = DEFAULT_TIME_ZONE, targetHour = DEFAULT_SUMMARY_HOUR) {
  const zone = validTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  const hour = configuredHour(targetHour);
  const parts = partsInTimeZone(new Date(now).getTime(), zone);
  const localDate = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  return { localDate, localHour: parts.hour, targetHour: hour, timeZone: zone, due: parts.hour >= hour };
}

async function claimDelivery(store, current, localDate, now) {
  const existing = current?.data || {};
  if (existing.localDate === localDate && existing.status === "sent") return { skipped: "already-sent" };
  if (existing.localDate === localDate && existing.status === "sending" && Number(existing.expiresAt) > now.getTime()) {
    return { skipped: "already-running" };
  }

  const claimId = randomUUID();
  const claim = {
    localDate,
    status: "sending",
    claimId,
    startedAt: now.toISOString(),
    expiresAt: now.getTime() + 10 * 60 * 1000,
  };
  const condition = current?.etag ? { onlyIfMatch: current.etag } : { onlyIfNew: true };
  const write = await store.setJSON(SUMMARY_LOG_KEY, claim, condition);
  if (!write.modified) return { skipped: "claim-lost" };
  const record = await store.getWithMetadata(SUMMARY_LOG_KEY, { type: "json", consistency: "strong" });
  if (record?.data?.claimId !== claimId || !record.etag) return { skipped: "claim-lost" };
  return { record };
}

async function finishDelivery(store, claimRecord, status, details = {}) {
  const next = {
    ...claimRecord.data,
    ...details,
    status,
    completedAt: new Date().toISOString(),
  };
  delete next.expiresAt;
  const write = await store.setJSON(SUMMARY_LOG_KEY, next, { onlyIfMatch: claimRecord.etag });
  if (!write.modified) throw new Error("The daily summary delivery record changed unexpectedly.");
}

async function postToDiscord(channelId, token, content) {
  const response = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
  });
  if (!response.ok) throw new Error(`Discord API returned ${response.status} while posting the daily match summary.`);
}

async function runDailySummary(now = new Date()) {
  const token = env("DISCORD_BOT_TOKEN");
  const channelId = discordId(env("DISCORD_DAILY_SUMMARY_CHANNEL_ID"));
  if (!token) throw new Error("DISCORD_BOT_TOKEN is not configured.");
  if (!channelId) throw new Error("DISCORD_DAILY_SUMMARY_CHANNEL_ID is not configured with a numeric Discord channel ID.");

  const timeZone = env("COACH_TIME_ZONE") || DEFAULT_TIME_ZONE;
  const timing = dailySummaryTiming(now, timeZone, env("DISCORD_DAILY_SUMMARY_HOUR"));
  if (!timing.due) return { sent: false, reason: "before-daily-hour", ...timing };

  const store = getStore({ name: WORKSPACE_STORE, consistency: "strong" });
  const workspace = await store.get(WORKSPACE_KEY, { type: "json", consistency: "strong" });
  if (!workspace) throw new Error("The coaching workspace has not been synced yet.");
  const current = await store.getWithMetadata(SUMMARY_LOG_KEY, { type: "json", consistency: "strong" });
  const claim = await claimDelivery(store, current, timing.localDate, now);
  if (!claim.record) return { sent: false, reason: claim.skipped, ...timing };

  const messages = dailyMatchSummaryMessages(workspace, now, 1900, timing.timeZone);
  try {
    for (const content of messages) await postToDiscord(channelId, token, content);
    await finishDelivery(store, claim.record, "sent", { messageCount: messages.length });
    return { sent: true, messageCount: messages.length, ...timing };
  } catch (error) {
    await finishDelivery(store, claim.record, "failed", { error: clean(error?.message || error, 300) }).catch(() => {});
    throw error;
  }
}

export default async () => {
  try {
    const result = await runDailySummary(new Date());
    console.log("Discord daily match summary:", JSON.stringify(result));
    return json(result);
  } catch (error) {
    console.error("Discord daily match summary failed:", error?.message || error);
    return json({ sent: false, error: error?.message || "Daily match summary failed." }, 500);
  }
};

// Netlify cron expressions run in UTC. Running hourly and gating against the
// coaching timezone keeps the configured local delivery hour correct across DST.
export const config = { schedule: "0 * * * *" };
