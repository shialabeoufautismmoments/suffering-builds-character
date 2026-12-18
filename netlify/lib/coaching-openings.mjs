import { getStore } from "@netlify/blobs";
import roster from "../../data/players.json" with { type: "json" };
import coaching from "../../data/testimonials.json" with { type: "json" };

// Only public coach profiles and explicitly published statuses belong here.
// Do not read client availability, private HQ accounts or booking calendars.
export const games = ["Overwatch", "Deadlock", "Valorant", "Apex Legends"];
export function availabilityCoaches(players, listings) {
  const enabled = new Set(listings.filter(coach => coach.enabled !== false).map(coach => coach.playerId));
  return players.filter(player => player.includeInAvailability === true || enabled.has(player.id))
    .map(({ id, name }) => ({ id, name }));
}
export const coaches = availabilityCoaches(roster.players, coaching.coaches);
export const key = "openings-v1";

export function publicEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.filter(item => games.includes(item?.game) && coaches.some(c => c.id === item.coach)
    && ["open", "waitlist"].includes(item.status))
    .map(({ game, coach, status }) => ({ game, coach, status }));
}

export const openingStore = () => getStore({ name: "hone-public-coaching", consistency: "strong" });

export async function readOpenings() {
  const record = await openingStore().getWithMetadata(key, { type: "json" });
  return { games, coaches, entries: publicEntries(record?.data?.entries), version: record?.etag || null };
}
