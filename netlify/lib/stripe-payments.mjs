import { getStore } from "@netlify/blobs";
import Stripe from "stripe";
import { postToCoachingChannel } from "./coaching-channel.mjs";
import { MONEY_RECEIVED, recordLeadPayment } from "./coaching-leads.mjs";
import { env } from "./env.mjs";
import { bookingPath, leadCharge } from "./lead-payments.mjs";

// "Training Services - Live Virtual" in https://docs.stripe.com/tax/tax-codes
const COACHING_TAX_CODE = "txcd_20060045";

const stripe = () => new Stripe(env("STRIPE_SECRET_KEY"), {
  httpClient: Stripe.createFetchHttpClient(), timeout: 10_000, maxNetworkRetries: 2,
});

export const readEvent = (body, signature) =>
  stripe().webhooks.constructEventAsync(body, signature, env("STRIPE_WEBHOOK_SECRET"));

const readSession = (client, id) =>
  client.checkout.sessions.retrieve(id, { expand: ["line_items", "payment_intent.latest_charge"] });

function paymentStatus(session) {
  const charge = session.payment_intent?.latest_charge;
  if (session.status === "expired") return "expired";
  if (session.status === "open") return "unpaid";
  if (session.payment_status === "unpaid") {
    return session.payment_intent?.status === "processing" ? "processing" : "failed";
  }
  if (charge?.disputed) return "disputed";
  if (charge?.refunded) return "refunded";
  return charge?.amount_refunded ? "partly refunded" : "paid";
}

const leadPayment = session => ({
  sessionId: session.id,
  status: paymentStatus(session),
  amount: session.amount_total,
  currency: session.currency,
  sessions: session.line_items?.data[0]?.quantity || 1,
  test: !session.livemode,
  createdAt: new Date(session.created * 1000).toISOString(),
});

// Returns the Stripe page to open, or the payment status when there is nothing left to pay.
export async function openLeadCheckout(lead, origin) {
  const client = stripe();
  const previous = lead.payment?.sessionId;
  if (previous) {
    const session = await readSession(client, previous).catch(error => {
      // A sandbox checkout does not exist for the live key.
      if (error.code === "resource_missing") return null;
      throw error;
    });
    if (session?.status === "open") return { url: session.url };
    if (session) {
      const { status } = await saveLeadPayment(session);
      if (!["expired", "failed"].includes(status)) return { status };
    }
  }

  const { unitAmount, minimum, perSession } = leadCharge(lead);
  const metadata = { leadId: lead.id };
  const session = await client.checkout.sessions.create({
    mode: "payment",
    ui_mode: "hosted_page",
    origin_context: "web",
    integration_identifier: "hosted_web_0001",
    client_reference_id: lead.id,
    metadata,
    line_items: [{
      quantity: minimum,
      ...(perSession ? { adjustable_quantity: { enabled: true, minimum, maximum: Math.max(minimum, 10) } } : {}),
      price_data: {
        currency: "usd",
        unit_amount: unitAmount,
        tax_behavior: "exclusive",
        product_data: { name: lead.packageName, tax_code: COACHING_TAX_CODE },
      },
    }],
    payment_intent_data: { description: `HONE coaching: ${lead.packageName}`, metadata },
    custom_text: { submit: { message: `Next, you'll set a time with your coach. Cancel at least 24 hours before your session for a full refund. Later cancellations and missed sessions aren't refunded. [Full policy](${origin}/refund-policy.html)` } },
    // Turn this on only after adding a tax registration in Stripe.
    automatic_tax: { enabled: env("STRIPE_AUTOMATIC_TAX") === "true" },
    success_url: `${origin}${bookingPath(lead)}`,
    cancel_url: `${origin}/?booking=cancelled#coaching-intake`,
  }, { idempotencyKey: `lead-${lead.id}-after-${previous || "none"}` });
  await recordLeadPayment(lead.id, { ...leadPayment(session), sessions: minimum });
  return { url: session.url };
}

const money = (amount, currency) => `$${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;

const announce = (title, details, subject, url) => postToCoachingChannel({
  allowed_mentions: { parse: [] },
  embeds: [{
    title, url, color: 0x8f00ff,
    fields: Object.entries(details).filter(([, value]) => value)
      .map(([name, value]) => ({ name, value: String(value).slice(0, 1000), inline: true })),
    timestamp: new Date().toISOString(),
  }],
}, subject);

// The webhook and the player's return from Stripe both land here, in either order. Whichever
// changes the saved status first posts to Discord. Pass a session that was just read from Stripe.
async function saveLeadPayment(session) {
  const sessionId = session.id;
  const payment = leadPayment(session);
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
  const title = {
    paid: "New paid booking", failed: "Payment failed", refunded: "Payment refunded",
    "partly refunded": "Payment partly refunded", disputed: "Payment disputed. Respond in Stripe",
  }[lead.payment.status];
  if (!title) return payment;
  await announce(`${payment.test ? "[TEST] " : ""}${title} — ${lead.name}`, {
    Package: lead.packageName, Amount: money(payment.amount, payment.currency),
    Sessions: payment.sessions, Discord: lead.discord, Coach: lead.preferredCoachName, Availability: lead.availability,
  }, `saved lead ${leadId}`, `${env("URL") || "https://sbchone.com"}/apps/hq/?view=waitlist&lead=${encodeURIComponent(leadId)}`);
  return payment;
}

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
      if (object.mode === "payment") return saveLeadPayment(await readSession(client, object.id));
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
      return data[0]?.mode === "payment" ? saveLeadPayment(await readSession(client, data[0].id)) : undefined;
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
