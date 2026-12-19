import { paymentsEnabled } from "../lib/lead-payments.mjs";
import { handleEvent, readEvent } from "../lib/stripe-payments.mjs";

export default async (request) => {
  if (!paymentsEnabled()) return new Response("Payments are not configured.", { status: 503 });
  let event;
  try {
    event = await readEvent(await request.text(), request.headers.get("stripe-signature") || "");
  } catch {
    return new Response("Invalid signature.", { status: 400 });
  }
  try {
    await handleEvent(event);
    return Response.json({ received: true });
  } catch (error) {
    // Stripe retries anything other than a 2xx response.
    console.error(`Could not process Stripe event ${event.id} (${event.type}):`, error.message);
    return new Response("Try again later.", { status: 500 });
  }
};

export const config = { path: "/api/stripe-webhook", method: "POST" };
