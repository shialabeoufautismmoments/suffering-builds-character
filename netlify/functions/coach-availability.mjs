import { getStore } from "@netlify/blobs";
import { verifySession } from "../lib/coach-auth.mjs";
import { readAvailability } from "../lib/client-availability.mjs";

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export default async request => {
  if (!verifySession(request)) return json({ error: "Unlock the coaching app again." }, 401);
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);

  const clientId = new URL(request.url).searchParams.get("clientId");
  if (!clientId) return json({ error: "Select a client." }, 400);
  const store = getStore({ name: "coachsbc-workspace", consistency: "strong" });
  const workspace = await store.get("shared/team-workspace-v2", { type: "json" });
  const client = workspace?.clients?.find(item => item.id === clientId && !item.archivedAt);
  if (!client) return json({ error: "This client is not active in the shared workspace." }, 404);

  const now = Date.now();
  const days = await readAvailability(client.id, now);
  return json({ days: days.map(day => ({ ...day, windows: day.windows.filter(window => window.endAt > now) })) });
};

export const config = { path: "/api/coach-availability" };
