import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import {
  DEFAULT_TIME_ZONE,
  clean,
  discordId,
  discordTimestamp,
  effectiveReminderSettings,
  escapeDiscordMarkdown,
  zonedTimeToUtc,
} from "../lib/discord-bot.mjs";
import { notifySessionRequests, openRequestNotifications } from "../lib/session-request-notifications.mjs";

const WORKSPACE_STORE = "coachsbc-workspace";
const WORKSPACE_KEY = "shared/team-workspace-v2";
const REMINDER_LOG_KEY = "shared/discord-reminder-log-v1";
const DEFAULT_OFFSETS = [1440, 60];
const DEFAULT_GRACE_MINUTES = 10;

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const env = key => clean(globalThis.Netlify?.env?.get?.(key) || process.env[key] || "", 4000);

function reminderOffsets() {
  const raw = env("DISCORD_REMINDER_OFFSETS_MINUTES");
  if (!raw) return DEFAULT_OFFSETS;
  const values = raw.split(",").map(Number).filter(value => Number.isInteger(value) && value > 0);
  return values.length ? values : DEFAULT_OFFSETS;
}

function clientDiscordId(client, session) {
  return discordId(session?.discordUserId) || discordId(client?.discordId) || discordId(client?.discord);
}

function coachDiscordId(coach) {
  // An explicitly cleared ID disables DMs, even if the old contact field contains an ID.
  const value = coach?.discordId ?? coach?.discord;
  if (typeof value !== "string") return "";
  const id = value.trim().replace(/^<@!?(\d{17,20})>$/, "$1");
  return /^\d{17,20}$/.test(id) ? id : "";
}

function validWebhook(url) {
  return /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/i.test(clean(url, 300));
}

function offsetLabel(minutes) {
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? "" : "s"}`;
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? "" : "s"}`;
  return `${minutes} minutes`;
}

function sessionTitle(session) {
  return clean(session.title || session.topics || session.notes || "coaching session", 120);
}

export function reminderContent({ client, session, instant, offset, coachUserId }) {
  if (coachUserId) {
    const name = escapeDiscordMarkdown(clean(client?.name || session.guestName, 100).replace(/[<>]/g, "").replace(/\s+/g, " "));
    return `🔔 Upcoming coaching session${name ? ` with **${name}**` : ""} — ${discordTimestamp(instant)} (${discordTimestamp(instant, "R")}).`;
  }
  const mention = clientDiscordId(client, session);
  const prefix = mention ? `<@${mention}> ` : "";
  const focus = clean(session.notes || session.topics || "", 450);
  const focusLine = focus && focus !== sessionTitle(session) ? `\nFocus: ${focus}` : "";
  return `${prefix}Reminder: your ${sessionTitle(session)} is in ${offsetLabel(offset)} — ${discordTimestamp(instant)} (${discordTimestamp(instant, "R")}).${focusLine}\nIf you need to reschedule, message your coach ASAP.`;
}

async function botPost(path, body) {
  const token = env("DISCORD_BOT_TOKEN");
  if (!token) throw new Error("Missing DISCORD_BOT_TOKEN.");
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method: "POST",
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error(`Discord API returned ${response.status}.`);
  return response;
}

async function postToDiscord({ client, session, coachUserId, key }, content) {
  if (coachUserId) {
    const response = await botPost("/users/@me/channels", { recipient_id: coachUserId });
    const channelId = discordId((await response.json()).id);
    if (!channelId) throw new Error("Discord did not return a DM channel.");
    await botPost(`/channels/${channelId}/messages`, {
      content,
      allowed_mentions: { parse: [] },
      // Protect overlapping runs before either one has saved the reminder log.
      nonce: createHash("sha256").update(key).digest("hex").slice(0, 24),
      enforce_nonce: true,
    });
    return "coach-dm";
  }

  const mention = clientDiscordId(client, session);
  const allowed_mentions = mention ? { parse: [], users: [mention] } : { parse: [] };
  const selectedChannel = discordId(session.discordChannelId);

  if (!selectedChannel && validWebhook(client.webhook)) {
    const response = await fetch(client.webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, username: "CoachSBC Reminders", allowed_mentions }),
      signal: AbortSignal.timeout(4000),
      redirect: "error",
    });
    if (!response.ok) throw new Error(`Discord webhook returned ${response.status}.`);
    return "webhook";
  }

  const channelId = selectedChannel || discordId(env("DISCORD_REMINDER_CHANNEL_ID"));
  if (!channelId) throw new Error("Missing Discord reminder channel.");
  await botPost(`/channels/${channelId}/messages`, { content, allowed_mentions });
  return "bot";
}

export function dueReminders(workspace, sent = {}, now = new Date(), options = {}) {
  const fallbackTimeZone = options.timeZone || workspace.settings?.timeZone || DEFAULT_TIME_ZONE;
  const defaultOffsets = options.offsets || DEFAULT_OFFSETS;
  const lastOffset = Math.min(...defaultOffsets);
  const graceMinutes = Number(options.graceMinutes);
  const graceMs = (Number.isFinite(graceMinutes) && graceMinutes > 0 ? graceMinutes : DEFAULT_GRACE_MINUTES) * 60_000;
  const inWindow = target => now >= target && now - target <= graceMs;
  const clients = new Map((workspace.clients || []).map(client => [client.id, client]));
  const coaches = new Map((workspace.coaches || []).filter(coach => coach?.id).map(coach => [coach.id, coach]));
  const due = new Map();

  for (const session of workspace.scheduled || []) {
    if (!session?.id || session.done || session.cancelled || session.hidden) continue;
    const client = clients.get(session.clientId);
    if (client?.archivedAt || (session.clientId && !client)) continue;
    const coach = coaches.get(session.coachId) || coaches.get(client?.coachId);
    const coachUserId = coachDiscordId(coach);
    const reminderSettings = effectiveReminderSettings(client, defaultOffsets);
    const notifyClient = client && !reminderSettings.paused && (clientDiscordId(client, session) || validWebhook(client.webhook));
    if (!notifyClient && !coachUserId) continue;
    const timeZone = clean(session.timeZone, 80) || fallbackTimeZone;
    const instant = session.startAt ? new Date(session.startAt) : zonedTimeToUtc(session.date, session.time, timeZone);
    if (!instant || !Number.isFinite(instant.getTime()) || instant <= now) continue;
    const item = { client, session, instant, timeZone };

    for (const offset of notifyClient ? reminderSettings.offsets : []) {
      // Include the wall-clock slot so editing/rescheduling a meeting creates
      // a new reminder cycle. Preserve old id:offset log entries only for
      // legacy sessions that predate modification timestamps.
      const key = `${session.id}:${session.date}T${session.time}:${offset}`;
      const legacyKey = `${session.id}:${offset}`;
      if (sent[key] || (!session.updatedAt && sent[legacyKey])) continue;
      if (inWindow(instant - offset * 60_000)) due.set(key, { ...item, key, offset });
    }

    if (!coachUserId) continue;
    // Coach DMs follow the server schedule regardless of the client's preferences.
    const changedAt = Date.parse(session.updatedAt || session.createdAt);
    for (const offset of defaultOffsets) {
      const key = `coach:${coachUserId}:${session.id}:${instant.getTime()}:${offset}`;
      if (sent[key]) continue;
      const target = instant - offset * 60_000;
      // A short-notice booking or reschedule can miss every regular reminder.
      const shortNotice = offset === lastOffset && changedAt > target && inWindow(changedAt);
      if (inWindow(target) || shortNotice) due.set(key, { ...item, key, offset, coachUserId });
    }
  }
  return [...due.values()];
}

function trimLog(log) {
  return Object.fromEntries(
    Object.entries(log || {})
      .sort((left, right) => String(right[1]).localeCompare(String(left[1])))
      .slice(0, 1000)
  );
}

async function saveReminderLog(store, current, log) {
  const options = current?.etag ? { onlyIfMatch: current.etag } : { onlyIfNew: true };
  const result = await store.setJSON(REMINDER_LOG_KEY, trimLog(log), options);
  if (result.modified) return;
  const latest = await store.getWithMetadata(REMINDER_LOG_KEY, { type: "json", consistency: "strong" });
  if (!latest?.etag) throw new Error("Could not safely save the Discord reminder log.");
  const merged = { ...(latest.data || {}), ...log };
  const retry = await store.setJSON(REMINDER_LOG_KEY, trimLog(merged), { onlyIfMatch: latest.etag });
  if (!retry.modified) throw new Error("The Discord reminder log changed repeatedly.");
}

async function runReminders({ dryRun = false } = {}) {
  const store = getStore({ name: WORKSPACE_STORE, consistency: "strong" });
  const workspace = await store.get(WORKSPACE_KEY, { type: "json", consistency: "strong" });
  if (!workspace) return { checked: 0, sent: 0, skipped: 0, errors: ["No coaching workspace has been synced yet."] };

  // Retries any client request that could not be posted when it was saved.
  if (!dryRun) await notifySessionRequests(openRequestNotifications(workspace), { store });

  const logRecord = await store.getWithMetadata(REMINDER_LOG_KEY, { type: "json", consistency: "strong" });
  const legacyLog = workspace.settings?.discordReminderLog || {};
  const sentLog = { ...legacyLog, ...(logRecord?.data || {}) };
  const due = dueReminders(workspace, sentLog, new Date(), {
    timeZone: env("COACH_TIME_ZONE") || workspace.settings?.timeZone || DEFAULT_TIME_ZONE,
    offsets: reminderOffsets(),
    graceMinutes: env("DISCORD_REMINDER_GRACE_MINUTES"),
  });
  const results = [];

  for (const item of due) {
    const content = reminderContent(item);
    const result = { key: item.key, client: item.client?.name || item.client?.id || item.session.guestName || "" };
    if (dryRun) {
      results.push({ ...result, dryRun: true, content });
      continue;
    }
    try {
      const via = await postToDiscord(item, content);
      sentLog[item.key] = new Date().toISOString();
      results.push({ ...result, via });
    } catch (error) {
      results.push({ ...result, error: error.message || "Discord send failed." });
    }
  }

  if (!dryRun && results.some(result => !result.error)) await saveReminderLog(store, logRecord, sentLog);
  return {
    checked: (workspace.scheduled || []).length,
    due: due.length,
    sent: dryRun ? 0 : results.filter(result => !result.error).length,
    errors: results.filter(result => result.error),
    results,
  };
}

export default async request => {
  const url = new URL(request.url);
  const adminSecret = env("DISCORD_REMINDER_ADMIN_SECRET");
  const authorized = !!adminSecret && url.searchParams.get("secret") === adminSecret;
  const dryRun = url.searchParams.get("dryRun") === "1";
  if (dryRun && !authorized) return json({ error: "Dry run requires DISCORD_REMINDER_ADMIN_SECRET." }, 401);
  const result = await runReminders({ dryRun });
  if (authorized) return json(result, result.errors?.length ? 207 : 200);
  return json({ checked: result.checked, due: result.due, sent: result.sent, errorCount: result.errors?.length || 0 }, result.errors?.length ? 207 : 200);
};

export const config = { schedule: "*/5 * * * *" };
