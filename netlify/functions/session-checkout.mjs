import { openClientCheckout } from "../lib/client-purchases.mjs";
import { paymentsEnabled } from "../lib/lead-payments.mjs";

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// Opens Stripe for a purchase saved from the client app. Also confirms the payment when they return.
export default async (request) => {
  if (!paymentsEnabled()) return json({ error: "Online payment is unavailable right now." }, 503);
  const body = await request.json().catch(() => null);
  if (typeof body?.code !== "string" || typeof body.requestId !== "string") {
    return json({ error: "Open this purchase from your Sessions page." }, 400);
  }
  try {
    const result = await openClientCheckout(body, new URL(request.url).origin);
    return result ? json(result) : json({ error: "This purchase is no longer available. Refresh and try again." }, 404);
  } catch (error) {
    console.error("Could not open a client checkout:", error.code || error.type || "", error.message);
    return json({ error: "We couldn’t reach checkout. Please try again." }, 503);
  }
};

export const config = {
  path: "/api/session-checkout",
  method: "POST",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
