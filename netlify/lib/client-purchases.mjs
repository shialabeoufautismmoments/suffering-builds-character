import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { oneTimeCharge } from "../../apps/shared/coaching-packages.mjs";
import { MAX_SESSIONS } from "../../apps/shared/session-count.mjs";
import { catalog } from "./coaching-catalog.mjs";
import { MONEY_RECEIVED } from "./coaching-leads.mjs";
import { readOpenings } from "./coaching-openings.mjs";
import { findClientByCode } from "./discord-bot.mjs";
import { paymentsEnabled } from "./lead-payments.mjs";
import {
  announce, checkoutPayment, createCheckout, findSession, hqUrl, money, paymentTitle, stripe,
} from "./stripe-checkout.mjs";

const WORKSPACE_KEY = "shared/team-workspace-v2";
const json = { type: "json" };
const workspaceStore = () => getStore({ name: "coachsbc-workspace", consistency: "strong" });
const orderStore = () => getStore({ name: "hone-client-orders", consistency: "strong" });
const normal = value => String(value ?? "").trim().toLowerCase();
// HQ calls the game "Overwatch 2" and the booking form calls it "Overwatch".
const gameName = value => normal(value).replace(/^overwatch 2$/, "overwatch");

export const assignedCoachIds = client =>
  [...new Set([client?.coachId, ...(Array.isArray(client?.coachIds) ? client.coachIds : [])].filter(Boolean))];

// Coaches link a template to a package sold once at a flat price, which says how many sessions it includes.
function linkedTemplate(workspace, item, charge) {
  const template = !charge.perSession && (workspace.packageTemplates || []).find(({ websitePackageId }) => websitePackageId === item.id);
  return template && Number(template.total) >= 1 ? { id: template.id, name: template.name, total: Math.floor(template.total) } : null;
}

/* -- What a client can buy --------------------------------------------------- */
// Uses the public price list. A coach who is full for new players stays available to their own clients.
export async function clientOffers(workspace, client) {
  if (client.archivedAt || !paymentsEnabled()) return [];
  const items = catalog.map(item => ({ item, charge: oneTimeCharge(item) })).filter(({ item, charge }) =>
    charge && (!item.games.length || item.games.some(game => gameName(game) === gameName(client.game))));
  if (!items.length) return [];

  const openings = await readOpenings().catch(error => {
    console.error("Could not read coach openings for the client app:", error.message);
    return { coaches: [], entries: [] };
  });
  // Profiles saved before the request-form setting existed are matched by name.
  const profileOf = ({ id, name }) => (workspace.coaches || []).find(coach =>
    coach.publicCoachId === undefined ? normal(coach.name) === normal(name) : coach.publicCoachId === id);
  const isOwn = coach => assignedCoachIds(client).includes(profileOf(coach)?.id);
  const isOpen = ({ id }) => openings.entries.some(entry =>
    entry.coach === id && entry.status === "open" && gameName(entry.game) === gameName(client.game));

  return items.flatMap(({ item, charge }) => {
    const coaches = openings.coaches.filter(coach => item.coachIds.includes(coach.id) && (isOwn(coach) || isOpen(coach)));
    if (item.coachIds.length && !coaches.length) return [];
    const template = linkedTemplate(workspace, item, charge);
    return [{
      id: item.id, name: item.name, service: item.service, coachNames: coaches.map(coach => coach.name),
      coachId: coaches.length === 1 && profileOf(coaches[0])?.id || "",
      unitAmount: charge.unitAmount, minimum: charge.minimum, maximum: charge.perSession ? MAX_SESSIONS : 1,
      discounts: item.discounts, ...(template ? { template } : {}),
    }];
  });
}

/* -- Checkout ---------------------------------------------------------------- */
const orderKey = (clientId, requestId) =>
  createHash("sha256").update(JSON.stringify([clientId, requestId])).digest("hex");

// Returns the Stripe page to open, or the payment status when there is nothing left to pay.
// Returns null when the code or the request is not valid.
export async function openClientCheckout({ code, requestId }, origin) {
  const workspace = await workspaceStore().get(WORKSPACE_KEY, json);
  const client = findClientByCode(workspace, code);
  const request = client?.sessionRequests?.find(item => item.id === requestId);
  if (!request?.purchasePackage) return null;
  if (request.paidAt) return { status: "paid" };

  const orderId = orderKey(client.id, request.id);
  const order = await orderStore().get(`order/${orderId}`, json);
  const api = stripe();
  if (order) {
    const session = await findSession(api, order.sessionId);
    if (session?.status === "open" && request.status === "open") return { url: session.url };
    if (session && session.status !== "open") {
      const { status } = await saveClientPurchase(session);
      if (!["expired", "failed"].includes(status)) return { status };
    }
  }
  if (request.status !== "open" || client.archivedAt) return null;

  const many = request.sessionCount > 1;
  const session = await createCheckout(api, {
    name: request.packageName, unitAmount: request.unitAmount, percentOff: request.percentOff, quantity: request.sessionCount,
    metadata: { clientOrder: orderId }, reference: orderId, origin,
    nextStep: `Next, your coach will confirm your session time${many ? "s" : ""}.`,
    successUrl: `${origin}/apps/client/?checkout=success`,
    cancelUrl: `${origin}/apps/client/?checkout=cancelled`,
    idempotencyKey: `client-${orderId}-after-${order?.sessionId || "none"}`,
  });
  // Keep the order outside the workspace, which any open HQ tab can overwrite.
  await orderStore().setJSON(`order/${orderId}`, { clientId: client.id, requestId: request.id, sessionId: session.id });
  return { url: session.url };
}

/* -- Payment ----------------------------------------------------------------- */
// The webhook and the client's return from Stripe both land here, in either order. Each checkout
// is one package with a fixed ID, so repeated events can never add sessions twice.
export async function saveClientPurchase(session) {
  const payment = checkoutPayment(session);
  const { status } = payment;
  if (!MONEY_RECEIVED.includes(status)) return payment;
  const orderId = session.metadata.clientOrder;
  const order = await orderStore().get(`order/${orderId}`, json);
  if (!order) throw new Error(`No saved client order ${orderId} for checkout ${session.id}.`);

  const refunded = session.payment_intent?.latest_charge?.amount_refunded || 0;
  const store = workspaceStore();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = await store.getWithMetadata(WORKSPACE_KEY, json);
    if (!current?.data || !current.etag) throw new Error("The coaching workspace could not be read.");
    const workspace = current.data;
    const client = (workspace.clients || []).find(item => item.id === order.clientId);
    if (!client) {
      // Retrying cannot bring the client back, so tell the coaches instead.
      console.error(`Client ${order.clientId} was removed before checkout ${session.id} was recorded.`);
      await announce(`Payment ${status} for a removed client. Check it in Stripe`, {
        Amount: money(payment.amount, payment.currency), Checkout: session.id,
      }, `client order ${orderId}`);
      return payment;
    }

    const now = new Date().toISOString();
    const request = client.sessionRequests?.find(item => item.id === order.requestId);
    const id = `stripe-${session.id}`;
    const template = request?.template;
    const sessions = template?.total || payment.sessions;
    const saved = client.packages?.find(item => item.id === id);
    const fields = { paid: true, status, price: (payment.amount - refunded) / 100 };
    if (saved && Object.keys(fields).every(key => saved[key] === fields[key])) return payment;
    const item = saved || {
      id, stripeSessionId: session.id, name: `${payment.test ? "[TEST] " : ""}${template?.name || request?.packageName || "Coaching sessions"}`,
      ...(template ? { templateId: template.id } : {}), total: sessions, used: 0, date: now.slice(0, 10),
    };
    Object.assign(item, fields);
    // A full refund leaves nothing to schedule. After a partial one, the coach sets the new total.
    if (status === "refunded") item.total = Number(item.used) || 0;
    if (!saved) (client.packages ||= []).push(item);
    // From here on the count is what's left to schedule, not what Stripe charged for.
    if (request && !request.paidAt) Object.assign(request, { paidAt: now, status: "open", sessionCount: Math.min(sessions, MAX_SESSIONS) });
    if (request && status === "refunded" && request.status === "open") Object.assign(request, { status: "dismissed", resolvedAt: now });
    client.updatedAt = now;
    workspace.cloud = { ...workspace.cloud, revision: Number(workspace.cloud?.revision || 0) + 1, updatedAt: now };

    const write = await store.setJSON(WORKSPACE_KEY, workspace, { onlyIfMatch: current.etag });
    // Netlify Blobs reports a failed conditional write as modified, only without an ETag.
    if (!write?.modified || !write.etag) continue;

    await announce(`${payment.test ? "[TEST] " : ""}${paymentTitle(status, "Client bought sessions")} — ${client.name}`, {
      Package: request?.packageName, Amount: money(payment.amount, payment.currency), Sessions: sessions,
      Discord: client.discord, "Preferred times": request?.preferredTimes, Message: request?.message,
    }, `client order ${orderId}`, hqUrl("view=today"));
    return payment;
  }
  throw new Error("The workspace kept changing. The payment will be recorded on the next try.");
}
