import { COACHING_FOCUSES, canPreferCoach, coachSupportsFocus } from "../../apps/shared/coaching-focus.mjs";
import { countsSessions, matchingPackages, oneTimeCharge } from "../../apps/shared/coaching-packages.mjs";
import { countLabel, parseSessionCount } from "../../apps/shared/session-count.mjs";
import { readCoachBookingUrl } from "../lib/cal-bookings.mjs";
import { postToCoachingChannel } from "../lib/coaching-channel.mjs";
import { catalog } from "../lib/coaching-catalog.mjs";
import { createCoachingLead } from "../lib/coaching-leads.mjs";
import { readOpenings } from "../lib/coaching-openings.mjs";
import { env } from "../lib/env.mjs";
import { canPayOnline, bookingPath, leadCharge } from "../lib/lead-payments.mjs";
import { acceptedPolicies } from "../lib/policies.mjs";
import { recordSiteEvent } from "../lib/site-analytics.mjs";

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const clean = (value, max) => String(value ?? "")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
  .trim()
  .slice(0, max);

const oneLine = (value, max) => clean(value, max).replace(/\s+/g, " ");

function optionalHttpUrl(value) {
  const candidate = oneLine(value, 500);
  if (!candidate) return "";
  try {
    const url = new URL(candidate);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

export default async (request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return json({ error: "Send the booking as JSON." }, 415);
  }
  if (Number(request.headers.get("content-length") || 0) > 15_000) {
    return json({ error: "This booking is too large." }, 413);
  }

  const input = await request.json().catch(() => ({}));
  if (oneLine(input.website, 200)) return json({ ok: true });

  const application = {
    name: oneLine(input.name, 80),
    discord: oneLine(input.discord, 80),
    game: oneLine(input.game, 80),
    rank: oneLine(input.rank, 80),
    role: oneLine(input.role, 120),
    service: oneLine(input.service, 80),
    coachingFocus: input.coachingFocus,
    availability: oneLine(input.availability, 200),
    vodUrl: optionalHttpUrl(input.vodUrl),
    goals: clean(input.goals, 1800),
    referralCode: oneLine(input.referralCode, 32).toUpperCase().replace(/[^A-Z0-9-]/g, ""),
    landingPath: oneLine(input.landingPath, 180).split(/[?#]/)[0],
    referrerHost: oneLine(input.referrerHost, 120).toLowerCase().replace(/[^a-z0-9.:-]/g, ""),
    utmSource: oneLine(input.utmSource, 100),
    utmMedium: oneLine(input.utmMedium, 100),
    utmCampaign: oneLine(input.utmCampaign, 120),
    utmContent: oneLine(input.utmContent, 120),
    utmTerm: oneLine(input.utmTerm, 120),
  };
  if (!application.landingPath.startsWith("/")) application.landingPath = "/";

  const required = ["name", "discord", "game", "rank", "role", "service"];
  if (required.some(field => !application[field])) {
    return json({ error: "Complete every required field before sending." }, 400);
  }
  if (input.vodUrl && !application.vodUrl) {
    return json({ error: "The VOD link must be a valid http or https URL." }, 400);
  }
  if (input.consent !== true) {
    return json({ error: "Agree to the privacy, terms, and cancellation policies before sending." }, 400);
  }

  // Applications from older versions of the form may omit the focus.
  const { game, service, coachingFocus } = application;
  let priced = false;
  let selected = { service };
  if (coachingFocus !== undefined && !COACHING_FOCUSES.includes(coachingFocus)) {
    return json({ error: "Choose mechanics, gamesense or both." }, 400);
  }
  if (service === "Coaching duo" && (game !== "Overwatch" || (coachingFocus && coachingFocus !== "Both"))) {
    return json({ error: "Duo coaching covers both mechanics and gamesense in Overwatch." }, 400);
  }
  const assigned = catalog.find(item => item.id === input.packageId)?.coachIds.length;
  let availableCoaches;
  if (input.preferredCoachId || assigned) {
    if (!coachSupportsFocus(input.preferredCoachId, game, coachingFocus)) {
      return json({ error: "For this game, choose mechanics with psev or leave the coach preference open." }, 400);
    }
    let openings;
    try {
      openings = await readOpenings();
    } catch {
      return json({ error: "We couldn't check coach availability. Try again or go back and select Help me choose." }, 503);
    }
    availableCoaches = openings.coaches.filter(c => canPreferCoach(openings, c.id, game, coachingFocus, catalog));
  }
  if (input.preferredCoachId) {
    const coach = availableCoaches.find(c => c.id === input.preferredCoachId);
    if (!coach) {
      return json({ code: "coach_unavailable", error: "Please review your coach preference." }, 409);
    }
    application.preferredCoachId = coach.id;
    application.preferredCoachName = coach.name;
  }

  if (coachingFocus || input.packageId || service === "Coaching duo") {
    const item = matchingPackages(catalog, {
      ...application, availableCoachIds: availableCoaches?.map(coach => coach.id),
    }).find(option => option.id === input.packageId);
    if (!item || input.packagePrice !== item.price || (service === "Coaching duo" && input.preferredCoachId)) {
      return json({ error: "Check your coaching package and price. Refresh the page if the options have changed." }, 400);
    }
    application.packageId = item.id;
    const matching = availableCoaches?.filter(coach => item.coachIds?.includes(coach.id)) || [];
    if (!application.preferredCoachId && matching.length === 1) {
      application.preferredCoachId = matching[0].id;
      application.preferredCoachName = matching[0].name;
    }
    application.packageName = !application.preferredCoachId && matching.length
      ? item.name + " · " + matching.map(coach => coach.name).join(" / ") : item.name;
    application.packagePrice = item.price;
    application.packageDiscounts = item.discounts;
    priced = Boolean(oneTimeCharge(item));
    selected = { service, price: item.price };
  }
  const counted = countsSessions(selected);
  if (counted) {
    const { minimum = 1 } = oneTimeCharge(selected) || {};
    // Forms loaded before this field existed start at the package minimum.
    application.sessionCount = input.sessionCount === undefined ? minimum : parseSessionCount(input.sessionCount);
    if (!application.sessionCount) return json({ error: "Choose a whole number of sessions from 1 to 52." }, 400);
    if (application.sessionCount < minimum) return json({ error: `This package starts at ${countLabel(minimum)}.` }, 400);
  }
  // The player agreed to the total on their screen. Forms loaded before discounts existed leave this out.
  const charge = leadCharge(application);
  if (charge && input.unitAmount !== undefined && input.unitAmount !== charge.unitAmount) {
    return json({ error: "Check your coaching package and price. Refresh the page if the options have changed." }, 400);
  }
  if (!application.goals && !priced) {
    return json({ error: "Tell us what you want to improve so we can give you a price." }, 400);
  }

  let lead;
  try {
    lead = await createCoachingLead({
      ...application,
      source: "website",
      acceptedPolicies: acceptedPolicies(),
    });
  } catch (error) {
    console.error("Could not save coaching application:", error);
    return json({ error: "We could not safely save your booking. Please try again shortly." }, 503);
  }

  const attributionSource = application.referralCode
    ? "Referral"
    : application.utmSource || application.referrerHost || "Direct";
  try {
    await recordSiteEvent({
      event: "application", page: application.landingPath, source: attributionSource,
      campaign: application.utmCampaign, label: application.service,
    });
  } catch (error) {
    console.error("Could not update anonymous application analytics:", error);
  }

  const siteUrl = (env("URL") || "https://sbchone.com").replace(/\/$/, "");
  const hqUrl = `${siteUrl}/apps/hq/?view=waitlist&lead=${encodeURIComponent(lead.id)}`;

  const fields = [
    { name: "Discord", value: application.discord, inline: true },
    { name: "Game", value: application.game, inline: true },
    { name: "Rank", value: application.rank, inline: true },
    { name: application.game === "Apex Legends" ? "Legends" : application.game === "Valorant" ? "Agents" : "Role / heroes", value: application.role, inline: true },
    ...(coachingFocus ? [{ name: "Coaching focus", value: coachingFocus === "Both" ? "Mechanics and gamesense" : coachingFocus, inline: true }] : []),
    { name: "Coaching format", value: application.service, inline: true },
    ...(application.packageName ? [{ name: "Package", value: application.packageName + " · " + application.packagePrice, inline: false }] : []),
    ...(counted ? [{ name: "Sessions", value: String(application.sessionCount) + (charge?.percentOff ? ` · ${charge.percentOff}% off` : ""), inline: true }] : []),
    ...(application.preferredCoachName ? [{ name: "Preferred coach", value: application.preferredCoachName, inline: true }] : []),
  ];
  if (application.availability) fields.push({ name: "Availability", value: application.availability, inline: false });
  if (application.vodUrl) fields.push({ name: "VOD / replay", value: application.vodUrl, inline: false });
  if (application.referralCode) fields.push({ name: "Referral", value: application.referralCode, inline: true });
  if (application.utmCampaign) fields.push({ name: "Campaign", value: application.utmCampaign, inline: true });

  const payOnline = canPayOnline(lead);
  if (payOnline) fields.push({ name: "Payment", value: "Not paid yet. You'll get another message once it is.", inline: false });

  const delivered = await postToCoachingChannel({
    allowed_mentions: { parse: [] },
    embeds: [{
      title: `${priced ? "New booking" : "New quote request"} — ${application.name}`,
      ...(application.goals ? { description: `**What they want to improve**\n${application.goals}` } : {}),
      url: hqUrl,
      color: 0x8f00ff,
      fields: [...fields, { name: "Pipeline", value: `[Open saved lead in Coach HQ](${hqUrl})`, inline: false }],
      footer: { text: `Saved lead ${lead.id} • HONE Coaching` },
      timestamp: new Date().toISOString(),
    }],
  }, `saved lead ${lead.id}`);

  // Paid sessions reach the calendar from /api/book, after Stripe confirms the payment.
  let bookingUrl = "";
  if (!payOnline && application.preferredCoachId) {
    try {
      bookingUrl = await readCoachBookingUrl({ id: application.preferredCoachId, name: application.preferredCoachName }, lead.id);
    } catch (error) {
      console.error(`Could not read the booking link for saved lead ${lead.id}:`, error);
    }
  }
  return json({
    ok: true, delivered, leadId: lead.id,
    ...(payOnline ? { checkoutUrl: bookingPath(lead) } : {}),
    ...(bookingUrl ? { bookingUrl, bookingCoach: application.preferredCoachName } : {}),
  });
};

export const config = {
  path: "/api/coaching-intake",
  rateLimit: {
    windowLimit: 5,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};
