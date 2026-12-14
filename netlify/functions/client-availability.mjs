import { getStore } from "@netlify/blobs";
import { normalizeAvailability, readAvailability, saveAvailability } from "../lib/client-availability.mjs";
import { findClientByCode } from "../lib/discord-bot.mjs";

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export default async request => {
  if (request.method !== "GET" && request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
  const code = request.headers.get("x-client-code");
  if (!code) return json({ error: "Invalid client code." }, 401);

  const store = getStore({ name: "coachsbc-workspace", consistency: "strong" });
  const workspace = await store.get("shared/team-workspace-v2", { type: "json" });
  const client = findClientByCode(workspace, code);
  if (!client?.id || client.archivedAt) return json({ error: "Invalid client code." }, 401);

  const now = Date.now();
  if (request.method === "GET") return json({ days: await readAvailability(client.id, now) });

  const { days: changes, error } = normalizeAvailability(await request.json().catch(() => null), now);
  if (error) return json({ error }, 400);
  const days = await saveAvailability(client.id, changes, now);
  if (!days) return json({ error: "Availability changed while saving. Try again." }, 409);
  return json({ days });
};

export const config = { path: "/api/client-availability" };
