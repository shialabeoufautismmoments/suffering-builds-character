import Stripe from "stripe";
import { MAX_SESSIONS } from "../../apps/shared/session-count.mjs";
import { postToCoachingChannel } from "./coaching-channel.mjs";
import { env } from "./env.mjs";

// "Training Services - Live Virtual" in https://docs.stripe.com/tax/tax-codes
const COACHING_TAX_CODE = "txcd_20060045";

export const stripe = () => new Stripe(env("STRIPE_SECRET_KEY"), {
  httpClient: Stripe.createFetchHttpClient(), timeout: 10_000, maxNetworkRetries: 2,
});

export const readSession = (client, id) =>
  client.checkout.sessions.retrieve(id, { expand: ["line_items", "payment_intent.latest_charge"] });

// A sandbox checkout does not exist for the live key.
export const findSession = (client, id) => readSession(client, id).catch(error => {
  if (error.code === "resource_missing") return null;
  throw error;
});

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

export const checkoutPayment = session => ({
  sessionId: session.id,
  status: paymentStatus(session),
  amount: session.amount_total,
  currency: session.currency,
  sessions: session.line_items?.data[0]?.quantity || 1,
  test: !session.livemode,
  createdAt: new Date(session.created * 1000).toISOString(),
});

export function createCheckout(client, {
  name, unitAmount, percentOff, quantity, minimum, adjustable, severalSessions = quantity > 1, metadata, reference, nextStep, origin, successUrl, cancelUrl, idempotencyKey,
}) {
  return client.checkout.sessions.create({
    mode: "payment",
    ui_mode: "hosted_page",
    origin_context: "web",
    integration_identifier: "hosted_web_0001",
    client_reference_id: reference,
    metadata: { ...metadata, sessionCount: String(quantity) },
    line_items: [{
      quantity,
      ...(adjustable ? { adjustable_quantity: { enabled: true, minimum, maximum: MAX_SESSIONS } } : {}),
      price_data: {
        currency: "usd",
        unit_amount: unitAmount,
        tax_behavior: "exclusive",
        product_data: {
          name, tax_code: COACHING_TAX_CODE,
          ...(percentOff ? { description: `Includes ${percentOff}% off for buying ${quantity} sessions` } : {}),
        },
      },
    }],
    payment_intent_data: { description: `HONE coaching: ${name}`, metadata },
    custom_text: { submit: { message: `${nextStep} Cancel at least 24 hours before ${severalSessions ? "a session for a full refund of that session" : "your session for a full refund"}. Later cancellations and missed sessions aren't refunded. [Full policy](${origin}/refund-policy.html)` } },
    // Turn this on only after adding a tax registration in Stripe.
    automatic_tax: { enabled: env("STRIPE_AUTOMATIC_TAX") === "true" },
    success_url: successUrl,
    cancel_url: cancelUrl,
  }, { idempotencyKey });
}

export const money = (amount, currency) => `$${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;

export const paymentTitle = (status, paid) => ({
  paid, failed: "Payment failed", refunded: "Payment refunded",
  "partly refunded": "Payment partly refunded", disputed: "Payment disputed. Respond in Stripe",
})[status];

export const announce = (title, details, subject, url) => postToCoachingChannel({
  allowed_mentions: { parse: [] },
  embeds: [{
    title, url, color: 0x8f00ff,
    fields: Object.entries(details).filter(([, value]) => value)
      .map(([name, value]) => ({ name, value: String(value).slice(0, 1000), inline: true })),
    timestamp: new Date().toISOString(),
  }],
}, subject);

export const hqUrl = query => `${env("URL") || "https://sbchone.com"}/apps/hq/?${query}`;
