import { getStore } from "@netlify/blobs";
import { calBookingUrl, calEventSlug } from "../../apps/shared/cal-link.mjs";
import { DEFAULT_TIME_ZONE, clean, partsInTimeZone, validTimeZone } from "./discord-bot.mjs";

const API = "https://api.cal.com/v2";
const API_VERSION = "2026-05-01";
const WORKSPACE_KEY = "shared/team-workspace-v2";
const MAX_PAGES = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const env = key => String(globalThis.Netlify?.env?.get?.(key) || process.env[key] || "").trim();
const workspaceStore = () => getStore({ name: "coachsbc-workspace", consistency: "strong" });
// A Cal.com key controls the coach's whole account. Keep keys out of the shared
// workspace, which every HQ browser and backup file holds a copy of.
const connectionStore = () => getStore({ name: "hone-cal-connections", consistency: "strong" });
const keyFor = coachId => `key/${encodeURIComponent(coachId)}`;
const statusFor = coachId => `status/${encodeURIComponent(coachId)}`;

/* -- Booking links --------------------------------------------------------- */
export function coachBookingUrl(workspace, { id, name }, leadId) {
  const normal = value => String(value ?? "").trim().toLowerCase();
  const linked = (workspace?.coaches || []).filter(coach => calBookingUrl(coach.calLink));
  // Profiles saved before the request-form setting existed are matched by name.
  const coach = linked.find(item => item.publicCoachId === id)
    || linked.find(item => item.publicCoachId === undefined && normal(item.name) === normal(name));
  if (!coach) return "";
  const url = new URL(calBookingUrl(coach.calLink));
  // Cal.com returns this reference with the booking, which ties it to the application.
  url.searchParams.set("metadata[leadId]", leadId);
  return url.href;
}

export async function readCoachBookingUrl(publicCoach, leadId) {
  const workspace = await workspaceStore().get(WORKSPACE_KEY, { type: "json" });
  return coachBookingUrl(workspace, publicCoach, leadId);
}

/* -- Cal.com API ----------------------------------------------------------- */
async function calRequest(path, apiKey) {
  let response;
  try {
    response = await fetch(API + path, {
      headers: { Authorization: `Bearer ${apiKey}`, "cal-api-version": API_VERSION },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error("Could not reach Cal.com.");
  }
  if ([401, 403].includes(response.status)) {
    throw new Error("Cal.com rejected this API key. Create a new key in Cal.com and add it here.");
  }
  if (!response.ok) throw new Error(`Cal.com returned an error (${response.status}).`);
  return response.json();
}

export async function fetchBookings(apiKey, now = Date.now()) {
  const bookings = [];
  let cursor = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ afterStart: new Date(now - DAY_MS).toISOString(), limit: "100" });
    if (cursor) query.set("cursor", cursor);
    const result = await calRequest(`/bookings?${query}`, apiKey);
    if (!Array.isArray(result.data)) throw new Error("Cal.com sent an unexpected response.");
    bookings.push(...result.data);
    cursor = result.pagination?.nextCursor;
    if (!cursor) break;
  }
  return bookings;
}

/* -- Connections ----------------------------------------------------------- */
export async function connectCoach(coachId, apiKey) {
  const { data } = await calRequest("/me", apiKey);
  if (!data?.id) throw new Error("Cal.com sent an unexpected response.");
  await connectionStore().setJSON(keyFor(coachId), {
    apiKey, accountId: data.id, account: clean(data.username || data.name, 80),
  });
}

export async function disconnectCoach(coachId) {
  await Promise.all([connectionStore().delete(keyFor(coachId)), connectionStore().delete(statusFor(coachId))]);
}

async function readConnections() {
  const store = connectionStore();
  const { blobs } = await store.list({ prefix: "key/" });
  const records = await Promise.all(blobs.map(async ({ key }) => {
    const record = await store.get(key, { type: "json" });
    return record && { coachId: decodeURIComponent(key.slice("key/".length)), ...record };
  }));
  return records.filter(Boolean);
}

// What HQ may see. Never include the key.
export async function connectionStatus() {
  const connections = await readConnections();
  return Object.fromEntries(await Promise.all(connections.map(async ({ coachId, account }) => {
    const status = await connectionStore().get(statusFor(coachId), { type: "json" });
    return [coachId, { account, syncedAt: status?.syncedAt || "", error: status?.error || "" }];
  })));
}

/* -- Schedule -------------------------------------------------------------- */
// Cal.com owns the time and whether a session is happening. HQ owns the client,
// the notes and whether it is done, so a sync never overwrites those.
export function ingestBookings(workspace, { coachId, accountId, bookings }, { timeZone, now = new Date() }) {
  const coach = (workspace.coaches || []).find(item => item.id === coachId);
  if (!coach) return 0;
  const scheduled = workspace.scheduled ||= [];
  const eventSlug = calEventSlug(coach.calLink);
  const byUid = new Map(bookings.map(booking => [booking.uid, booking]));
  const find = uid => scheduled.find(item => item.calUid === uid);
  const stamp = now.toISOString();
  let changed = 0;

  // The API also returns meetings the coach booked with someone else, and
  // bookings for their other event types. Neither belongs in the team schedule.
  const isCoaching = ({ hosts, eventType }) =>
    (!hosts?.length || hosts.some(host => host.id === accountId)) &&
    (!eventSlug || !eventType?.slug || eventType.slug === eventSlug);

  function clientFor(leadId, guestName) {
    const clients = (workspace.clients || []).filter(client => !client.archivedAt);
    if (leadId) return clients.find(client => client.leadId === leadId)?.id || "";
    const matches = clients.filter(client => guestName &&
      clean(client.name, 80).toLowerCase() === guestName.toLowerCase());
    return matches.length === 1 ? matches[0].id : "";
  }

  function findRescheduled(booking) {
    const seen = new Set();
    for (let uid = booking.rescheduledFromUid; uid && !seen.has(uid); uid = byUid.get(uid)?.rescheduledFromUid) {
      seen.add(uid);
      const item = find(uid);
      if (item) return item;
    }
  }

  for (const booking of bookings) {
    const start = new Date(booking.start);
    if (booking.status !== "accepted" || !/^[\w-]+$/.test(booking.uid) || Number.isNaN(start.getTime())) continue;
    let item = find(booking.uid);
    if (item?.done) continue;
    const previous = item ? null : findRescheduled(booking);
    if (!item && !previous && !isCoaching(booking)) continue;
    if (previous && !previous.done) item = previous;

    const local = partsInTimeZone(start.getTime(), timeZone);
    const pad = value => String(value).padStart(2, "0");
    const leadId = clean(booking.metadata?.leadId || previous?.leadId, 80);
    const guestName = clean(booking.attendees?.[0]?.name, 80);
    const fields = {
      calUid: booking.uid,
      startAt: start.toISOString(),
      date: `${local.year}-${pad(local.month)}-${pad(local.day)}`,
      time: `${pad(local.hour)}:${pad(local.minute)}`,
      timeZone,
      leadId,
      guestName,
      clientId: item?.clientId || previous?.clientId || clientFor(leadId, guestName),
    };
    if (!item) {
      scheduled.push({
        id: `cal-${booking.uid}`, ...fields, coachId, source: "cal", done: false,
        notes: previous?.notes || clean(booking.title, 200) || "Cal.com booking",
        createdAt: stamp, updatedAt: stamp,
      });
    } else if (Object.keys(fields).some(key => item[key] !== fields[key])) {
      Object.assign(item, fields, { updatedAt: stamp });
    } else continue;
    changed++;
  }

  // Keep cancelled sessions as tombstones so an HQ tab with an older copy
  // cannot merge them back in as active.
  for (const booking of bookings) {
    if (!["cancelled", "rejected"].includes(booking.status)) continue;
    const item = find(booking.uid);
    if (!item || item.done) continue;
    Object.assign(item, { done: true, cancelled: true, cancelledAt: stamp, updatedAt: stamp });
    changed++;
  }
  return changed;
}

async function updateSchedule(results) {
  const store = workspaceStore();
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await store.getWithMetadata(WORKSPACE_KEY, { type: "json" });
    if (!current?.data || !current.etag) throw new Error("Open Coach HQ once to create the shared workspace.");
    const workspace = current.data;
    const timeZone = [env("COACH_TIME_ZONE"), workspace.settings?.timeZone].find(zone => zone && validTimeZone(zone))
      || DEFAULT_TIME_ZONE;
    const changed = results.reduce((total, result) => total + ingestBookings(workspace, result, { timeZone }), 0);
    if (!changed) return 0;
    workspace.cloud = {
      ...workspace.cloud,
      revision: Number(workspace.cloud?.revision || 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    // setJSON drops the condition in @netlify/blobs 10.7.9, which would let this overwrite a coach's edits.
    const write = await store.set(WORKSPACE_KEY, JSON.stringify(workspace), { onlyIfMatch: current.etag });
    if (write.modified) return changed;
  }
  throw new Error("The workspace kept changing. Bookings will sync on the next run.");
}

export async function syncBookings() {
  const connections = await readConnections();
  if (!connections.length) return 0;
  const results = await Promise.all(connections.map(async connection => {
    try {
      return { ...connection, bookings: await fetchBookings(connection.apiKey) };
    } catch (error) {
      return { ...connection, error: error.message };
    }
  }));
  const fetched = results.filter(result => result.bookings);
  const changed = fetched.length ? await updateSchedule(fetched) : 0;

  await Promise.all(results.map(async ({ coachId, error = "" }) => {
    const store = connectionStore();
    const previous = await store.get(statusFor(coachId), { type: "json" });
    await store.setJSON(statusFor(coachId), {
      syncedAt: error ? previous?.syncedAt || "" : new Date().toISOString(), error,
    });
  }));
  return changed;
}
