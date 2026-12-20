import { oneTimeCharge } from "../../apps/shared/coaching-packages.mjs";
import { MAX_SESSIONS, parseSessionCount } from "../../apps/shared/session-count.mjs";
import { MONEY_RECEIVED } from "./coaching-leads.mjs";
import { env } from "./env.mjs";

const liveKey = () => /^[sr]k_live_/.test(env("STRIPE_SECRET_KEY"));

// A sandbox key on the live site would turn away real cards, and a live key on a preview
// would charge them. The deploy context is unknown only outside Netlify, such as in tests.
function keyFitsSite() {
  const context = globalThis.Netlify?.context?.deploy?.context;
  return !context || (context === "production") === liveKey();
}

// Never take a payment that the webhook could not record.
export const paymentsEnabled = () => Boolean(env("STRIPE_SECRET_KEY") && env("STRIPE_WEBHOOK_SECRET")) && keyFitsSite();
export const livePayments = () => paymentsEnabled() && liveKey();

// How many sessions to charge for. A flat price such as "$20 USD" is always sold once.
export const chargedSessions = ({ minimum, perSession }, count) =>
  perSession ? Math.min(MAX_SESSIONS, Math.max(minimum, parseSessionCount(count) || 1)) : 1;

// The price the player agreed to, not today's price list.
export function leadCharge(lead) {
  const charge = oneTimeCharge({ service: lead.service, price: lead.packagePrice });
  return charge && { ...charge, sessions: chargedSessions(charge, lead.sessionCount) };
}

export const canPayOnline = lead => paymentsEnabled()
  && !["Closed", "Archived"].includes(lead.status)
  && ![...MONEY_RECEIVED, "processing"].includes(lead.payment?.status)
  && Boolean(leadCharge(lead));

// The random lead ID is the player's private key to this one booking.
export const bookingPath = lead => `/api/book?lead=${encodeURIComponent(lead.id)}`;
