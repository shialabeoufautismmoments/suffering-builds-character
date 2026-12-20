import { getStore } from "@netlify/blobs";
import { verifySession } from "../lib/coach-auth.mjs";

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// HQ saves whole client profiles, so a tab with an older copy could drop sessions that a
// client bought while it was open. Stripe's records win. Everything else stays as HQ sent it.
export function preservePurchases(next, current) {
  const clients = new Map((next.clients || []).map(client => [client.id, client]));
  for (const original of current?.clients || []) {
    const client = clients.get(original.id);
    if (!client) continue;
    for (const item of original.packages || []) {
      if (!item.stripeSessionId) continue;
      const copy = (client.packages ||= []).find(pkg => pkg.id === item.id);
      if (!copy) client.packages.push(item);
      else {
        Object.assign(copy, { stripeSessionId: item.stripeSessionId, paid: item.paid, status: item.status, price: item.price });
        if (item.status === "refunded") copy.total = Number(copy.used) || 0;
      }
    }
    for (const request of original.sessionRequests || []) {
      if (!request.purchasePackage) continue;
      const copy = (client.sessionRequests ||= []).find(item => item.id === request.id);
      if (!copy) client.sessionRequests.push(request);
      else if (request.paidAt && !copy.paidAt) {
        Object.assign(copy, { paidAt: request.paidAt, status: request.status, sessionCount: request.sessionCount });
      }
    }
  }
}

export default async (request) => {
  if (!verifySession(request)) return json({ error: "Unlock the coaching app again." }, 401);

  const store = getStore({ name: "coachsbc-workspace", consistency: "strong" });
  const key = "shared/team-workspace-v2";

  if (request.method === "GET") {
    return json({ data: await store.get(key, { type: "json" }) || null });
  }

  if (request.method === "PUT") {
    const body = await request.json().catch(() => ({}));
    if (!body?.data || typeof body.data !== "object") {
      return json({ error: "Invalid workspace data." }, 400);
    }

    const currentRecord = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
    const current = currentRecord?.data || null;
    const currentRevision = Number(current?.cloud?.revision || 0);
    const baseRevision = Number(body.baseRevision || 0);
    if (current && baseRevision !== currentRevision) {
      return json({ error: "Workspace changed on another device.", data: current }, 409);
    }

    preservePurchases(body.data, current);
    const saved = {
      ...body.data,
      cloud: {
        ...(body.data.cloud || {}),
        revision: currentRevision + 1,
        updatedAt: new Date().toISOString()
      }
    };
    const serialized = JSON.stringify(saved);
    if (serialized.length > 4_500_000) {
      return json({ error: "Workspace is too large to sync." }, 413);
    }
    const condition = currentRecord?.etag ? { onlyIfMatch: currentRecord.etag } : { onlyIfNew: true };
    const write = await store.setJSON(key, saved, condition);
    if (!write.modified) {
      const latest = await store.get(key, { type: "json", consistency: "strong" });
      return json({ error: "Workspace changed on another device.", data: latest }, 409);
    }
    return json({ data: saved });
  }

  return json({ error: "Method not allowed." }, 405);
};

export const config = { path: "/api/coach-workspace" };
