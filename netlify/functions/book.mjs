import { readCoachBookingUrl } from "../lib/cal-bookings.mjs";
import { readCoachingLead } from "../lib/coaching-leads.mjs";
import { canPayOnline } from "../lib/lead-payments.mjs";
import { openLeadCheckout } from "../lib/stripe-payments.mjs";

const redirect = url => new Response(null, {
  status: 303, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
});

// One link for the whole booking: pay first, then pick a time with the coach.
export default async (request) => {
  const { origin, searchParams } = new URL(request.url);
  const home = state => redirect(`${origin}/?booking=${state}#coaching-intake`);
  try {
    const lead = await readCoachingLead(searchParams.get("lead"));
    if (!lead || ["Closed", "Archived"].includes(lead.status)) return home("unavailable");
    if (lead.payment?.status !== "paid") {
      if (lead.payment?.status !== "processing" && !canPayOnline(lead)) return home("unavailable");
      const { url, status } = await openLeadCheckout(lead, origin);
      if (url) return redirect(url);
      if (status !== "paid") return home(status === "processing" ? "processing" : "unavailable");
    }
    const coach = { id: lead.preferredCoachId, name: lead.preferredCoachName };
    const calendar = coach.id && await readCoachBookingUrl(coach, lead.id).catch(error => {
      console.error(`Could not read the calendar link for paid lead ${lead.id}:`, error.message);
    });
    return calendar ? redirect(calendar) : home("paid");
  } catch (error) {
    console.error("Could not continue a coaching booking:", error.code || error.type || "", error.message);
    return home("error");
  }
};

export const config = {
  path: "/api/book",
  method: "GET",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
