import { getStore } from "@netlify/blobs";
import { saveClientPurchase } from "./client-purchases.mjs";
import { MONEY_RECEIVED, recordLeadPayment } from "./coaching-leads.mjs";
import { env } from "./env.mjs";
import { bookingPath, leadCharge } from "./lead-payments.mjs";
import {
  announce, checkoutPayment, createCheckout, findSession, hqUrl, money, paymentTitle, readSession, stripe,
} from "./stripe-checkout.mjs";

export const readEvent = (body, signature) =>
  stripe().webhooks.constructEventAsync(body, signature, env("STRIPE_WEBHOOK_SECRET"));

// Returns the Stripe page to open, or the payment status when there is nothing left to pay.
export async function openLeadCheckout(lead, origin) {
  const client = stripe();
  const { unitAmount, percentOff, minimum, perSession, adjustable, sessions } = leadCharge(lead) || {};
  const previous = lead.payment?.sessionId;
  if (previous) {
    const session = await findSession(client, previous);
    if (session?.status === "open") {
      // A coach can change the number of sessions until the player pays. Checkouts made
      // before players could choose a number started at the package minimum.
      const offered = Number(session.metadata?.sessionCount) || minimum;
      if (!sessions || offered === sessions) return { url: session.url };
      // Stripe refuses this if the player has just paid, so nobody is charged twice.
      await client.checkout.sessions.expire(previous);
    } else if (session) {
      const { status } = await saveLeadPayment(session);
      if (!["expired", "failed"].includes(status)) return { status };
    }
  }

  const session = await createCheckout(client, {
    name: lead.packageName, unitAmount, quantity: sessions, minimum, adjustable, percentOff, severalSessions: sessions > 1 || !perSession,
    metadata: { leadId: lead.id }, reference: lead.id, origin,
    nextStep: sessions > 1
      ? "Next, you'll set a time for your first session. Your coach will plan the rest with you."
      : "Next, you'll set a time with your coach.",
    successUrl: `${origin}${bookingPath(lead)}`,
    cancelUrl: `${origin}/?booking=cancelled#coaching-intake`,
    idempotencyKey: `lead-${lead.id}-after-${previous || "none"}-x${sessions}`,
  });
  await recordLeadPayment(lead.id, { ...checkoutPayment(session), sessions });
  return { url: session.url };
}

// The webhook and the player's return from Stripe both land here, in either order. Whichever
// changes the saved status first posts to Discord. Pass a session that was just read from Stripe.
async function saveLeadPayment(session) {
  const sessionId = session.id;
  const payment = checkoutPayment(session);
  const leadId = session.metadata?.leadId;
  if (!leadId) return payment;
  const result = await recordLeadPayment(leadId, payment);
  if (!result && !MONEY_RECEIVED.includes(payment.status)) return payment;
  if (!result) throw new Error(`No saved lead ${leadId} for checkout ${sessionId}.`);
  const { before, lead } = result;
  if (lead.payment.sessionId !== sessionId) {
    if (payment.status === "paid") console.error(`Lead ${leadId} has a second paid checkout, ${sessionId}. Check it in Stripe.`);
    return payment;
  }
  if (before.payment?.status === lead.payment.status && before.payment?.sessionId === sessionId) return payment;
  const title = paymentTitle(lead.payment.status, "New paid booking");
  if (!title) return payment;
  await announce(`${payment.test ? "[TEST] " : ""}${title} — ${lead.name}`, {
    Package: lead.packageName, Amount: money(payment.amount, payment.currency),
    Sessions: payment.sessions, Discord: lead.discord, Coach: lead.preferredCoachName, Availability: lead.availability,
  }, `saved lead ${leadId}`, hqUrl(`view=waitlist&lead=${encodeURIComponent(leadId)}`));
  return payment;
}

// Website bookings belong to a lead. Purchases in the client app belong to an existing client.
const savePayment = session => session.metadata?.clientOrder ? saveClientPurchase(session) : saveLeadPayment(session);

// Team subscriptions and Dashboard invoices have no lead, so claim each event before posting it.
async function announceOnce(event, title, details) {
  const claim = await getStore({ name: "hone-stripe-events", consistency: "strong" })
    .setJSON(event.id, { type: event.type }, { onlyIfNew: true });
  if (claim?.modified === false) return;
  await announce(`${event.livemode ? "" : "[TEST] "}${title}`, details, `Stripe event ${event.id}`);
}

export async function handleEvent(event) {
  const client = stripe();
  const object = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      if (object.mode === "payment") return savePayment(await readSession(client, object.id));
      if (object.mode !== "subscription" || object.status !== "complete" || object.payment_status === "unpaid") return;
      const answers = Object.fromEntries((object.custom_fields || []).map(field => [field.key, field.text?.value]));
      return announceOnce(event, `New team subscription — ${object.metadata?.package || "Team coaching"}`, {
        Team: answers.team, Discord: answers.discord, "First month": money(object.amount_total, object.currency),
      });
    }
    case "charge.refunded":
    case "refund.failed":
    case "charge.dispute.created": {
      if (!object.payment_intent) return;
      const { data } = await client.checkout.sessions.list({ payment_intent: object.payment_intent, limit: 1 });
      return data[0]?.mode === "payment" ? savePayment(await readSession(client, data[0].id)) : undefined;
    }
    case "invoice.paid":
      // The first subscription invoice is already covered by the checkout event.
      if (object.billing_reason === "subscription_create" || !object.amount_paid) return;
      return announceOnce(event, `Invoice paid — ${object.customer_name || object.number}`, {
        Invoice: object.number, Amount: money(object.amount_paid, object.currency),
      });
    case "invoice.payment_failed":
      return announceOnce(event, `Invoice payment failed — ${object.customer_name || object.number}`, {
        Invoice: object.number, Amount: money(object.amount_due, object.currency),
      });
    case "customer.subscription.deleted":
      return announceOnce(event, `Team subscription ended — ${object.metadata?.package || "Team coaching"}`, {
        Subscription: object.id,
      });
  }
}
