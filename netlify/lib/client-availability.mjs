import { getStore } from "@netlify/blobs";
import { addDays, discordTimestamp, partsInTimeZone, validDate, validTimeZone, zonedTimeToUtc } from "./discord-bot.mjs";

const MAX_WINDOWS = 4;
const MAX_DAYS_AHEAD = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const keyFor = clientId => `client/${encodeURIComponent(clientId)}`;
const availabilityStore = () => getStore({ name: "coachsbc-availability", consistency: "strong" });

export function normalizeAvailabilityDay(input, now = Date.now()) {
  const { date, windows } = input || {};
  const timeZone = typeof input?.timeZone === "string" ? input.timeZone.trim() : "";
  if (typeof date !== "string" || !DATE.test(date) || !validDate(date)) return { error: "Choose a valid calendar date." };
  if (!Array.isArray(windows) || windows.length > MAX_WINDOWS) return { error: `Enter up to ${MAX_WINDOWS} time windows per date.` };
  if (!windows.length) return { day: { date, windows: [] } };
  if (!timeZone || timeZone.length > 80 || !validTimeZone(timeZone)) return { error: "Enter an IANA time zone such as America/Winnipeg." };

  const { year, month, day } = partsInTimeZone(now, timeZone);
  const localDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (date < localDate || date > addDays(localDate, MAX_DAYS_AHEAD)) {
    return { error: `Choose today or a date within the next ${MAX_DAYS_AHEAD} days in that time zone.` };
  }

  const normalized = [];
  for (const window of windows) {
    const { start, end } = window || {};
    if (typeof start !== "string" || typeof end !== "string" || !TIME.test(start) || !TIME.test(end) || start === end) {
      return { error: "Each window needs a start and a different end time." };
    }
    const endDate = end < start ? addDays(date, 1) : date;
    const startAt = zonedTimeToUtc(date, start, timeZone)?.getTime();
    const endAt = zonedTimeToUtc(endDate, end, timeZone)?.getTime();
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt) {
      return { error: "A time in this window does not exist on that date in your time zone. Choose a different time." };
    }
    normalized.push({ start, end, startAt, endAt });
  }

  normalized.sort((a, b) => a.startAt - b.startAt);
  if (normalized.some((window, index) => index > 0 && window.startAt < normalized[index - 1].endAt)) {
    return { error: "Time windows cannot overlap." };
  }
  if (normalized.every(window => window.endAt <= now)) return { error: "At least one window must end in the future." };
  return { day: { date, timeZone, windows: normalized } };
}

// Older clients submit a single date. A batch shares local clock times, but
// each date needs its own UTC conversion (including across DST changes).
export function normalizeAvailability(input, now = Date.now()) {
  const dates = input?.dates === undefined ? [input?.date] : input.dates;
  if (!Array.isArray(dates) || !dates.length || dates.length > MAX_DAYS_AHEAD + 1) {
    return { error: `Choose between 1 and ${MAX_DAYS_AHEAD + 1} dates.` };
  }
  const days = [];
  for (const date of new Set(dates)) {
    const { day, error } = normalizeAvailabilityDay({ date, windows: input?.windows, timeZone: input?.timeZone }, now);
    if (error) {
      const label = dates.length > 1 && typeof date === "string" && DATE.test(date) ? `${date} — ` : "";
      return { error: label + error };
    }
    days.push(day);
  }
  return { days };
}

function upcomingDays(days, now) {
  return (days || []).filter(day => day.windows.some(window => window.endAt > now));
}

export async function readAvailability(clientId, now = Date.now(), store = availabilityStore()) {
  const days = await store.get(keyFor(clientId), { type: "json" });
  return upcomingDays(days, now);
}

export async function saveAvailability(clientId, changes, now = Date.now(), store = availabilityStore()) {
  const key = keyFor(clientId);
  const days = Array.isArray(changes) ? changes : [changes];
  const selected = new Set(days.map(day => day.date));
  for (let attempt = 0; attempt < 4; attempt++) {
    const record = await store.getWithMetadata(key, { type: "json" });
    const remaining = upcomingDays(record?.data, now).filter(item => !selected.has(item.date));
    const updated = remaining.concat(upcomingDays(days, now)).sort((a, b) => a.date.localeCompare(b.date));

    const condition = record?.etag ? { onlyIfMatch: record.etag } : { onlyIfNew: true };
    if ((await store.setJSON(key, updated, condition)).modified) return updated;
  }
  return null;
}

export function availabilityMessage(clientName, days, { now = Date.now(), horizon = 7 } = {}) {
  const cutoff = now + horizon * DAY_MS;
  const ranges = days.flatMap(day => day.windows)
    .filter(({ startAt, endAt }) => endAt > now && startAt < cutoff)
    .sort((a, b) => a.startAt - b.startAt);
  if (!ranges.length) return null;

  const name = String(clientName || "Client").replace(/[<>\r\n]/g, " ").slice(0, 80).replace(/[\\*_~`|]/g, "\\$&");
  const heading = `**${name} · Available coaching times**\nNext ${horizon} day${horizon === 1 ? "" : "s"} · Times shown in your local time zone.`;
  const lines = ranges.map(({ startAt, endAt }) => `• ${discordTimestamp(startAt, "f")} – ${discordTimestamp(endAt, "f")}`);
  let content = heading;
  for (let index = 0; index < lines.length; index++) {
    if (content.length + lines[index].length > 1920) {
      return `${content}\n${lines.length - index} more window(s). Run the command with fewer days to narrow the list.`;
    }
    content += `\n${lines[index]}`;
  }
  return content;
}
