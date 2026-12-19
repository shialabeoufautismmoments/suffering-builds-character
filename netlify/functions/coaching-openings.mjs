import { verifySession } from "../lib/coach-auth.mjs";
import { key, openingStore, publicEntries, readOpenings } from "../lib/coaching-openings.mjs";
import { livePayments, paymentsEnabled } from "../lib/lead-payments.mjs";
export { availabilityCoaches } from "../lib/coaching-openings.mjs";

const json = (value, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

export default async function openings(request) {
  if (!["GET", "PUT"].includes(request.method)) return json({ error: "Method not allowed." }, 405);
  if (request.method === "PUT" && !verifySession(request)) return json({ error: "Unlock Coach HQ again." }, 401);
  try {
    if (request.method === "GET") return json({ ...await readOpenings(), payments: paymentsEnabled(), livePayments: livePayments() });
    const body = await request.json().catch(() => null);
    const entries = publicEntries(body?.entries);
    if (!Array.isArray(body?.entries) || entries.length !== body.entries.length ||
        new Set(entries.map(item => item.game + "/" + item.coach)).size !== entries.length ||
        !(body.version === null || (typeof body.version === "string" && body.version.length > 0))) {
      return json({ error: "Check the selected games, coaches and availability." }, 400);
    }
    const condition = body.version ? { onlyIfMatch: body.version } : { onlyIfNew: true };
    const result = await openingStore().setJSON(key, { entries }, condition);
    if (!result.modified) return json({ error: "Another coach updated availability. Reopen the editor to refresh." }, 409);
    return json({ ok: true });
  } catch {
    return json({ error: "Could not access coaching availability. Please try again." }, 503);
  }
}

export const config = { path: "/api/coaching-openings" };
