import { COACHING_FOCUSES, canPreferCoach, coachSupportsFocus } from "../../apps/shared/coaching-focus.mjs";
import { readCoachBookingUrl } from "../lib/cal-bookings.mjs";
import { createCoachingLead } from "../lib/coaching-leads.mjs";
import { readOpenings } from "../lib/coaching-openings.mjs";
import { recordSiteEvent } from "../lib/site-analytics.mjs";

import { coachingPackages, matchingPackages } from "../../apps/shared/coaching-packages.mjs";
import guide from "../../data/coaching-guide.json" with { type: "json" };
import individual from "../../data/testimonials.json" with { type: "json" };
import team from "../../data/team-coaching.json" with { type: "json" };
import roster from "../../data/players.json" with { type: "json" };

const catalog = coachingPackages(guide, individual, team, roster);
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const clean = (value, max) => String(value ?? "")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
  .trim()
  .slice(0, max);

const oneLine = (value, max) => clean(value, max).replace(/\s+/g, " ");

const env = key => String(globalThis.Netlify?.env?.get?.(key) || process.env[key] || "").trim();

function intakeWebhook(value) {
  const match = /^https:\/\/(?:discord|discordapp)\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w-]+)\/?(?:\?wait=(?:true|false))?$/i.exec(value);
  if (!match) return "";
  return `https://discord.com/api/webhooks/${match[1]}/${match[2]}?wait=true`;
}

async function deliverIntake(payload, leadId) {
  const webhook = intakeWebhook(env("DISCORD_INTAKE_WEBHOOK_URL"));
  const token = env("DISCORD_BOT_TOKEN");
  const channel = env("DISCORD_INTAKE_CHANNEL_ID");
  const destinations = [];
  if (webhook) destinations.push({ url: webhook, via: "webhook" });
  if (token && /^\d{17,20}$/.test(channel)) {
    destinations.push({ url: `https://discord.com/api/v10/channels/${channel}/messages`, via: "bot" });
  }
  if (!destinations.length) {
    console.error(`Lead ${leadId} saved. Configure DISCORD_INTAKE_WEBHOOK_URL or DISCORD_BOT_TOKEN with DISCORD_INTAKE_CHANNEL_ID.`);
  }

  for (const { url, via } of destinations) {
    const headers = { "Content-Type": "application/json" };
    if (via === "bot") headers.Authorization = `Bot ${token}`;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(via === "webhook" ? { ...payload, username: "HONE Coaching Intake" } : payload),
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) return true;
      console.error(`Discord intake ${via} returned HTTP ${response.status} for saved lead ${leadId}.`);
    } catch {
      // A lost response can mean Discord already posted it. Avoid a duplicate
      // and keep credentials from the request URL out of the logs.
      console.error(`Could not confirm Discord intake ${via} delivery for saved lead ${leadId}.`);
      return false;
    }
  }
  return false;
}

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
    return json({ error: "Send the application as JSON." }, 415);
  }
  if (Number(request.headers.get("content-length") || 0) > 15_000) {
    return json({ error: "Application is too large." }, 413);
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

  const required = ["name", "discord", "game", "rank", "role", "service", "availability", "goals"];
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
  }

  let lead;
  try {
    lead = await createCoachingLead({
      ...application,
      source: "website",
      acceptedPolicies: {
        privacy: "2026-08-25",
        terms: "2026-08-25",
        cancellation: "2026-08-24",
        acceptedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error("Could not save coaching application:", error);
    return json({ error: "We could not safely save the application. Please try again shortly." }, 503);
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
    ...(application.preferredCoachName ? [{ name: "Preferred coach", value: application.preferredCoachName, inline: true }] : []),
    { name: "Availability", value: application.availability, inline: false },
  ];
  if (application.vodUrl) fields.push({ name: "VOD / replay", value: application.vodUrl, inline: false });
  if (application.referralCode) fields.push({ name: "Referral", value: application.referralCode, inline: true });
  if (application.utmCampaign) fields.push({ name: "Campaign", value: application.utmCampaign, inline: true });

  const delivered = await deliverIntake({
    allowed_mentions: { parse: [] },
    embeds: [{
      title: `New coaching application — ${application.name}`,
      description: `**What they want to improve**\n${application.goals}`,
      url: hqUrl,
      color: 0x8f00ff,
      fields: [...fields, { name: "Pipeline", value: `[Open saved lead in Coach HQ](${hqUrl})`, inline: false }],
      footer: { text: `Saved lead ${lead.id} • HONE Coaching` },
      timestamp: new Date().toISOString(),
    }],
  }, lead.id);

  let bookingUrl = "";
  if (application.preferredCoachId) {
    try {
      bookingUrl = await readCoachBookingUrl({ id: application.preferredCoachId, name: application.preferredCoachName }, lead.id);
    } catch (error) {
      console.error(`Could not read the booking link for saved lead ${lead.id}:`, error);
    }
  }
  return json({
    ok: true, delivered, leadId: lead.id,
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
