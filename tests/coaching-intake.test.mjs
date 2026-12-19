import assert from "node:assert/strict";
import test from "node:test";
import { setEnvironmentContext } from "@netlify/blobs";
import intake from "../netlify/functions/coaching-intake.mjs";
import { updateCoachingLead } from "../netlify/lib/coaching-leads.mjs";
import { coaches } from "../netlify/lib/coaching-openings.mjs";

import guide from "../data/coaching-guide.json" with { type: "json" };
import roster from "../data/players.json" with { type: "json" };
import team from "../data/team-coaching.json" with { type: "json" };

const bot = { DISCORD_BOT_TOKEN: "fixture-bot", DISCORD_INTAKE_CHANNEL_ID: "154000000000000001" };
const channel = `https://discord.com/api/v10/channels/${bot.DISCORD_INTAKE_CHANNEL_ID}/messages`;
const webhook = "https://discord.com/api/webhooks/154000000000000002/fixture-hook";
const application = {
  name: "Test Player", discord: "testplayer", game: "Overwatch", rank: "Gold", role: "Support",
  service: "Individual coaching", availability: "Weekends UTC", goals: "Improve positioning", consent: true,
};

async function submit(t, settings, {
  failSave = false, hookStatus = 200, botStatus = 200, preference, entries = [], conflict = false,
  fields = {}, invalid = false, coaches: hqCoaches, failWorkspace = false,
} = {}) {
  const previous = { netlify: globalThis.Netlify, env: process.env, context: globalThis.netlifyBlobsContext };
  t.after(() => {
    globalThis.Netlify = previous.netlify;
    process.env = previous.env;
    globalThis.netlifyBlobsContext = previous.context;
  });
  process.env = {};
  globalThis.netlifyBlobsContext = undefined;
  globalThis.Netlify = { env: new Map(Object.entries(settings)) };
  const edgeURL = "https://blobs.test";
  setEnvironmentContext({ edgeURL, uncachedEdgeURL: edgeURL, siteID: "fixture", token: "test" });

  const blobs = new Map();
  const calls = [];
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { origin, pathname } = new URL(url);
    if (origin === edgeURL) {
      if (pathname.endsWith("/team-workspace-v2")) {
        if (failWorkspace) return new Response(null, { status: 500 });
        return hqCoaches ? Response.json({ coaches: hqCoaches }, { headers: { etag: "w1" } }) : new Response(null, { status: 404 });
      }
      if (pathname.endsWith("/openings-v1")) return Response.json({ entries }, { headers: { etag: "v1" } });
      if (options.method.toUpperCase() === "PUT") {
        if (failSave && pathname.includes("/lead/")) return new Response(null, { status: 412 });
        blobs.set(pathname, options.body);
        return new Response(null, { headers: { etag: "test" } });
      }
      return new Response(blobs.get(pathname), { status: blobs.has(pathname) ? 200 : 404, headers: { etag: "test" } });
    }
    const auth = new Headers(options.headers).get("authorization");
    calls.push({ url: String(url), auth, method: options.method, body: options.body, saved: [...blobs.keys()] });
    if (hookStatus === "timeout") throw new Error(`Timeout calling ${url}`);
    return Response.json({ id: "154000000000000003" }, { status: String(url) === channel ? botStatus : hookStatus });
  });

  const selected = fields.service === "Coaching duo" ? "duo:psev+ash"
    : fields.coachingFocus === "Mechanics" && guide.services.some(item => item.id === "mechanics" && item.enabled !== false) ? "guide:mechanics"
    : fields.game === "Deadlock" && fields.coachingFocus === "Gamesense" ? "guide:dlgamesense"
    : "quote:Individual coaching";
  const prices = Object.fromEntries(guide.services.map(item => ["guide:" + item.id, item.price]));
  prices["duo:psev+ash"] = roster.coachingDuos.find(item => item.firstCoachId === "psev").price;
  const pkg = fields.coachingFocus ? { packageId: selected, packagePrice: prices[selected] || "Price on request" } : {};
  const response = await intake(new Request("https://site.test/api/coaching-intake", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...application, ...pkg, ...fields, preferredCoachId: preference, preferredCoachName: "Spoof" }),
  }));
  const result = await response.json();
  if (conflict || invalid) {
    assert.equal(response.status, conflict ? 409 : 400);
    if (conflict) assert.equal(result.code, "coach_unavailable");
    assert.equal(blobs.size + calls.length, 0);
    return;
  }
  assert.doesNotMatch(JSON.stringify(console.error.mock.calls.map(call => call.arguments.map(String))), /fixture-hook|fixture-bot/);
  assert.equal(response.status, failSave ? 503 : 200);
  if (!failSave) {
    assert.equal(result.ok, true);
    const key = [...blobs.keys()].find(path => path.endsWith(`/lead/${result.leadId}`));
    assert.ok(key, "The application must be available in Coach HQ");
    assert.equal(JSON.parse(blobs.get(key)).goals, application.goals);
    const lead = JSON.parse(blobs.get(key));
    assert.equal(lead.preferredCoachId, preference);
    assert.equal(lead.preferredCoachName, coaches.find(c => c.id === preference)?.name);
    assert.equal(lead.service, fields.service ?? application.service);
    assert.equal(lead.coachingFocus, fields.coachingFocus);
    assert.equal(lead.assignedCoachId, "");
    assert.equal(lead.packageId, fields.packageId ?? pkg.packageId);
    assert.equal(lead.packagePrice, fields.packagePrice ?? pkg.packagePrice);
    if (lead.service === "Coaching duo") assert.match(lead.packageName, /psev \+ Ash/);
    for (const call of calls) {
      assert.ok(call.saved.includes(key), "The lead must be saved before contacting Discord");
      assert.equal(call.method, "POST");
      assert.equal(call.auth, call.url === channel ? "Bot fixture-bot" : null);
      const payload = JSON.parse(call.body);
      assert.equal(payload.embeds[0].fields.find(f => f.name === "Preferred coach")?.value, lead.preferredCoachName);
      assert.equal(payload.embeds[0].fields.find(f => f.name === "Coaching focus")?.value,
        fields.coachingFocus === "Both" ? "Mechanics and gamesense" : fields.coachingFocus);
      if (lead.packageName) assert.equal(payload.embeds[0].fields.find(f => f.name === "Package").value, lead.packageName + " · " + lead.packagePrice);
      assert.deepEqual(payload.allowed_mentions, { parse: [] });
      assert.ok(payload.embeds[0].title.includes(application.name));
      assert.equal(new URL(payload.embeds[0].url).searchParams.get("lead"), result.leadId);
    }
    if (fields.coachingFocus) {
      const updated = await updateCoachingLead(lead.id, { status: "Contacted" });
      assert.equal(updated.coachingFocus, fields.coachingFocus);
    }
  }
  return {
    delivered: result.delivered, destinations: calls.map(call => call.url),
    ...(result.bookingUrl ? { booking: [result.bookingCoach, result.bookingUrl.replace(result.leadId, "LEAD")] } : {}),
  };
}

const openPsev = { preference: "psev", entries: [{ game: "Overwatch", coach: "psev", status: "open" }] };
const hqPsev = { id: "hq1", name: "Sev", publicCoachId: "psev", calLink: "https://cal.com/psev/coaching" };

test("choosing a coach returns that coach's booking link after the lead is saved", async t => {
  const { booking } = await submit(t, bot, { ...openPsev, coaches: [{ id: "hq2", name: "Ash", calLink: "https://cal.com/ash" }, hqPsev] });
  assert.deepEqual(booking, ["psev", "https://cal.com/psev/coaching?metadata%5BleadId%5D=LEAD"]);
});

test("no coach choice, no saved link or an unreadable workspace leaves the normal confirmation", async t => {
  assert.equal((await submit(t, bot, { coaches: [hqPsev] })).booking, undefined);
  t.mock.restoreAll();
  assert.equal((await submit(t, bot, { ...openPsev, coaches: [{ ...hqPsev, calLink: "" }] })).booking, undefined);
  t.mock.restoreAll();
  assert.equal((await submit(t, bot, { ...openPsev, failWorkspace: true })).booking, undefined);
});

test("an open coach preference reaches HQ and Discord with the published name", async t => {
  await submit(t, bot, { preference: "psev", entries: [{ game: "Overwatch", coach: "psev", status: "open" }] });
});

for (const [game, coachingFocus] of [
  ["Overwatch", "Mechanics"], ["Overwatch", "Gamesense"], ["Overwatch", "Both"], ["Valorant", "Mechanics"],
]) {
  test(`psev's ${game} ${coachingFocus} selection reaches HQ and Discord separately from the service`, async t => {
    await submit(t, bot, {
      fields: { game, coachingFocus }, preference: "psev", entries: [{ game, coach: "psev", status: "open" }],
    });
  });
}

test("team application saves the published package price", async t => {
  const item = team.packages.find(pkg => pkg.enabled !== false);
  await submit(t, bot, { fields: { service: "Team coaching", coachingFocus: "Both", packageId: "team:" + item.name, packagePrice: item.price } });
});

test("a made-up duo cannot be requested", async t => {
  await submit(t, bot, { fields: { service: "Coaching duo", coachingFocus: "Both", packageId: "duo:psev+effort" }, invalid: true });
});

test("Overwatch duo applications accept a combined focus", async t => {
  await submit(t, bot, { fields: { service: "Coaching duo", coachingFocus: "Both" } });
});

for (const fields of [
  { game: "Deadlock", coachingFocus: "Gamesense" },
  { game: "Deadlock", coachingFocus: "Both" },
  { game: "Valorant", service: "Coaching duo", coachingFocus: "Mechanics" },
  { service: "Coaching duo", coachingFocus: "Gamesense" },
  { coachingFocus: "Mechanics", packageId: "guide:dlgamesense" },
  { coachingFocus: "Mechanics", packagePrice: "$1" },
  { coachingFocus: "Mechanics", packageId: "" },
  { coachingFocus: "Other" },
  { coachingFocus: ["Mechanics"] },
]) {
  test(`reject unsupported request before saving or alerting Discord: ${JSON.stringify(fields)}`, async t => {
    await submit(t, bot, {
      fields, invalid: true, preference: "psev", entries: [{ game: fields.game || "Overwatch", coach: "psev", status: "open" }],
    });
  });
}

for (const game of ["Valorant", "Quake"]) {
  for (const coachingFocus of ["Mechanics", "Gamesense", "Both"]) {
    test(`accept ${game} ${coachingFocus} without a preferred coach or a published opening`, async t => {
      await submit(t, bot, { fields: { game, coachingFocus } });
    });
  }
}

test("psev can be requested for mechanics in unlisted games", async t => {
  await submit(t, bot, { fields: { game: "Quake", coachingFocus: "Mechanics" }, preference: "psev" });
});

test("custom game names do not bypass psev's mechanics restriction", async t => {
  await submit(t, bot, { fields: { game: "Quake", coachingFocus: "Both" }, preference: "psev", invalid: true });
});

test("an unavailable coach package cannot be requested by omitting the preference", async t => {
  await submit(t, bot, { fields: { game: "Deadlock", coachingFocus: "Gamesense" }, invalid: true });
});

test("an explicit inquiry about gamesense can reach a different open coach", async t => {
  await submit(t, bot, {
    fields: { game: "Deadlock", coachingFocus: "Gamesense" }, preference: "effort",
    entries: [{ game: "Deadlock", coach: "effort", status: "open" }],
  });
});

for (const [game, status] of [["Deadlock", "open"], ["Overwatch", "waitlist"]]) {
  test(`reject preference when coach is only ${status} for ${game}`, async t => {
    await submit(t, bot, { preference: "psev", entries: [{ game, coach: "psev", status }], conflict: true });
  });
}

test("intake uses the explicit bot channel from Netlify.env", async t => {
  assert.deepEqual(await submit(t, bot), { delivered: true, destinations: [channel] });
});

test("intake accepts wait=true and never sends bot credentials to the webhook", async t => {
  const url = `${webhook}?wait=true`;
  const result = await submit(t, { ...bot, DISCORD_INTAKE_WEBHOOK_URL: url });
  assert.deepEqual(result, { delivered: true, destinations: [url] });
});

test("a deleted intake webhook falls back to the configured bot channel", async t => {
  const result = await submit(t, { ...bot, DISCORD_INTAKE_WEBHOOK_URL: webhook }, { hookStatus: 404 });
  assert.deepEqual(result, { delivered: true, destinations: [`${webhook}?wait=true`, channel] });
});

test("an unconfirmed webhook response does not trigger a potential duplicate bot post", async t => {
  const result = await submit(t, { ...bot, DISCORD_INTAKE_WEBHOOK_URL: webhook }, { hookStatus: "timeout" });
  assert.deepEqual(result, { delivered: false, destinations: [`${webhook}?wait=true`] });
});

test("intake never forwards application data to a lookalike webhook host", async t => {
  const url = webhook.replace("discord.com", "discord.com.example.test");
  assert.deepEqual(await submit(t, { DISCORD_INTAKE_WEBHOOK_URL: url }), { delivered: false, destinations: [] });
});

test("intake without Discord configuration keeps the lead private", async t => {
  assert.deepEqual(await submit(t, {}), { delivered: false, destinations: [] });
});

test("intake never guesses a channel from the bot and guild", async t => {
  const settings = { DISCORD_BOT_TOKEN: bot.DISCORD_BOT_TOKEN, DISCORD_GUILD_ID: "154000000000000004" };
  assert.deepEqual(await submit(t, settings), { delivered: false, destinations: [] });
});

test("a failed save prevents any Discord requests", async t => {
  assert.deepEqual((await submit(t, bot, { failSave: true })).destinations, []);
});

test("Discord permission errors leave the saved lead intact", async t => {
  assert.deepEqual(await submit(t, bot, { botStatus: 403 }), { delivered: false, destinations: [channel] });
});
