import { verifySession } from "../lib/coach-auth.mjs";
import { key, openingStore, publicEntries, readOpenings } from "../lib/coaching-openings.mjs";
export { availabilityCoaches } from "../lib/coaching-openings.mjs";

const json = (value, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

export default async function openings(request) {
  if (!["GET", "PUT"].includes(request.method)) return json({ error: "Method not allowed." }, 405);
  if (request.method === "PUT" && !verifySession(request)) return json({ error: "Unlock Coach HQ again." }, 401);
  try {
    if (request.method === "GET") return json(await readOpenings());
    const body = await request.json().catch(() => null);
    const entries = publicEntries(body?.entries);
    if (!Array.isArray(body?.entries) || entries.length !== body.entries.length ||
        new Set(entries.map(item => item.game + "/" + item.coach)).size !== entries.length ||
        !(body.version === null || (typeof body.version === "string" && body.version.length > 0))) {
      return json({ error: "Check the selected games, coaches and availability." }, 400);
    }
    const condition = body.version ? { onlyIfMatch: body.version } : { onlyIfNew: true };
    // In @netlify/blobs 10.7.9, set forwards the conditional headers while setJSON drops them.
    const result = await openingStore().set(key, JSON.stringify({ entries }), condition);
    if (!result.modified) return json({ error: "Another coach updated availability. Reopen the editor to refresh." }, 409);
    return json({ ok: true });
  } catch {
    return json({ error: "Could not access coaching availability. Please try again." }, 503);
  }
}

export const config = { path: "/api/coaching-openings" };
