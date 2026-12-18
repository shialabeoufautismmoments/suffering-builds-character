import { getStore } from "@netlify/blobs";
import { verifySession } from "../lib/coach-auth.mjs";
import roster from "../../data/players.json" with { type: "json" };
import coaching from "../../data/testimonials.json" with { type: "json" };

// Only public coach profiles and explicitly published statuses belong here.
// Do not read client availability, private HQ accounts or booking calendars.
const games = ["Overwatch", "Deadlock", "Valorant", "Apex Legends"];
export function availabilityCoaches(players, listings) {
  const enabled = new Set(listings.filter(coach => coach.enabled !== false).map(coach => coach.playerId));
  return players.filter(player => player.includeInAvailability === true || enabled.has(player.id))
    .map(({ id, name }) => ({ id, name }));
}
const coaches = availabilityCoaches(roster.players, coaching.coaches);
const key = "openings-v1";
const json = (value, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

function publicEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.filter(item => games.includes(item?.game) && coaches.some(c => c.id === item.coach)
    && ["open", "waitlist"].includes(item.status))
    .map(({ game, coach, status }) => ({ game, coach, status }));
}

export default async function openings(request) {
  if (!["GET", "PUT"].includes(request.method)) return json({ error: "Method not allowed." }, 405);
  if (request.method === "PUT" && !verifySession(request)) return json({ error: "Unlock Coach HQ again." }, 401);
  try {
    const store = getStore({ name: "hone-public-coaching", consistency: "strong" });
    if (request.method === "GET") {
      const record = await store.getWithMetadata(key, { type: "json" });
      return json({ games, coaches, entries: publicEntries(record?.data?.entries), version: record?.etag || null });
    }
    const body = await request.json().catch(() => null);
    const entries = publicEntries(body?.entries);
    if (!Array.isArray(body?.entries) || entries.length !== body.entries.length ||
        new Set(entries.map(item => item.game + "/" + item.coach)).size !== entries.length ||
        !(body.version === null || (typeof body.version === "string" && body.version.length > 0))) {
      return json({ error: "Check the selected games, coaches and availability." }, 400);
    }
    const condition = body.version ? { onlyIfMatch: body.version } : { onlyIfNew: true };
    // In @netlify/blobs 10.7.9, set forwards the conditional headers while setJSON drops them.
    const result = await store.set(key, JSON.stringify({ entries }), condition);
    if (!result.modified) return json({ error: "Another coach updated availability. Reopen the editor to refresh." }, 409);
    return json({ ok: true });
  } catch {
    return json({ error: "Could not access coaching availability. Please try again." }, 503);
  }
}

export const config = { path: "/api/coaching-openings" };
