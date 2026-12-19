import assert from "node:assert/strict";
import test from "node:test";
import { setEnvironmentContext } from "@netlify/blobs";
import Stripe from "stripe";
import { oneTimeCharge } from "../apps/shared/coaching-packages.mjs";
import coachLeads from "../netlify/functions/coach-leads.mjs";
import book from "../netlify/functions/book.mjs";
import intake from "../netlify/functions/coaching-intake.mjs";
import openings from "../netlify/functions/coaching-openings.mjs";
import webhook from "../netlify/functions/stripe-webhook.mjs";
import { createSession } from "../netlify/lib/coach-auth.mjs";
import { createCoachingLead, readCoachingLead, updateCoachingLead } from "../netlify/lib/coaching-leads.mjs";
import roster from "../data/players.json" with { type: "json" };

const SECRET = "whsec_fixture";
const keys = { STRIPE_SECRET_KEY: "rk_test_fixture", STRIPE_WEBHOOK_SECRET: SECRET };
const bot = { DISCORD_BOT_TOKEN: "fixture-bot", DISCORD_INTAKE_CHANNEL_ID: "154000000000000001" };
const duo = { service: "Coaching duo", packageId: "duo:psev+ash", packageName: "psev + Ash", packagePrice: "$25 USD/Session (2 Session Minimum)" };
const site = "https://site.test";

// Blob storage with real ETag rules, a small in-memory Stripe and a Discord recorder.
function setup(t, settings = { ...keys, ...bot }) {
  const previous = { netlify: globalThis.Netlify, env: process.env, context: globalThis.netlifyBlobsContext };
  t.after(() => {
    globalThis.Netlify = previous.netlify;
    process.env = previous.env;
    globalThis.netlifyBlobsContext = previous.context;
  });
  process.env = { COACH_SESSION_SECRET: "test-secret" };
  globalThis.Netlify = { env: new Map(Object.entries(settings)) };
  const edgeURL = "https://blobs.test";
  setEnvironmentContext({ edgeURL, uncachedEdgeURL: edgeURL, siteID: "fixture", token: "test" });

  const world = { blobs: new Map(), sessions: new Map(), byKey: new Map(), creates: [], posts: [], stripeDown: false, failSaves: 0 };
  let version = 0;
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input, options = {}) => {
    const url = new URL(input);
    const headers = new Headers(options.headers);
    const method = (options.method || "GET").toUpperCase();
    if (url.origin === edgeURL) {
      const saved = world.blobs.get(url.pathname);
      if (method === "PUT") {
        if (world.failSaves && url.pathname.includes("/lead/")) {
          world.failSaves -= 1;
          return new Response(null, { status: 400 });
        }
        if (headers.get("if-none-match") === "*" && saved) return new Response(null, { status: 412 });
        if (headers.has("if-match") && headers.get("if-match") !== saved?.etag) return new Response(null, { status: 412 });
        const etag = `"v${++version}"`;
        world.blobs.set(url.pathname, { body: options.body, etag });
        return new Response(null, { headers: { etag } });
      }
      return saved ? new Response(saved.body, { headers: { etag: saved.etag } }) : new Response(null, { status: 404 });
    }
    if (url.hostname === "discord.com") {
      world.posts.push(JSON.parse(options.body).embeds[0]);
      return Response.json({ id: "1" });
    }
    assert.equal(url.hostname, "api.stripe.com", `Unexpected request to ${url}`);
    if (world.stripeDown) return Response.json({ error: { type: "api_error", message: "down" } }, { status: 500, headers: { "stripe-should-retry": "false" } });
    if (method === "POST") {
      const key = headers.get("idempotency-key");
      const form = new URLSearchParams(options.body);
      world.creates.push({ key, form });
      if (!world.byKey.has(key)) {
        const id = `cs_test_${world.sessions.size + 1}`;
        const quantity = Number(form.get("line_items[0][quantity]"));
        world.sessions.set(id, {
          id, object: "checkout.session", mode: "payment", status: "open", payment_status: "unpaid", livemode: false, currency: "usd",
          amount_total: quantity * Number(form.get("line_items[0][price_data][unit_amount]")), created: 1_800_000_000 + world.sessions.size * 100_000,
          url: `https://checkout.stripe.com/${id}`, metadata: { leadId: form.get("metadata[leadId]") },
          line_items: { object: "list", data: [{ quantity }] }, payment_intent: null,
        });
        world.byKey.set(key, id);
      }
      return Response.json(world.sessions.get(world.byKey.get(key)));
    }
    if (url.pathname === "/v1/checkout/sessions") {
      const data = [...world.sessions.values()].filter(s => s.payment_intent?.id === url.searchParams.get("payment_intent"));
      return Response.json({ object: "list", data });
    }
    const session = world.sessions.get(url.pathname.split("/").at(-1));
    return session ? Response.json(session)
      : Response.json({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such session" } }, { status: 404 });
  });
  world.finish = (id, charge = {}, quantity) => {
    const session = world.sessions.get(id);
    if (quantity) {
      session.amount_total = session.amount_total / session.line_items.data[0].quantity * quantity;
      session.line_items.data[0].quantity = quantity;
    }
    Object.assign(session, {
      status: "complete", payment_status: "paid",
      payment_intent: { id: `pi_${id}`, status: "succeeded", latest_charge: { id: "ch_1", refunded: false, amount_refunded: 0, disputed: false, ...charge } },
    });
  };
  return world;
}

function setWorkspace(world, workspace) {
  world.blobs.set("/fixture/site:coachsbc-workspace/shared/team-workspace-v2", { body: JSON.stringify(workspace), etag: '"w"' });
}
const open = lead => book(new Request(`${site}/api/book?lead=${lead.id || lead}`));
async function deliver(type, object, { id = "evt_1", secret = SECRET, livemode = false } = {}) {
  const payload = JSON.stringify({ id, object: "event", type, livemode, data: { object } });
  const signature = new Stripe("rk_test_x").webhooks.generateTestHeaderString({ payload, secret });
  return webhook(new Request(`${site}/api/stripe-webhook`, { method: "POST", headers: { "stripe-signature": signature }, body: payload }));
}
const completed = (world, id, options) => deliver("checkout.session.completed", world.sessions.get(id), options);
const newLead = fields => createCoachingLead({ name: "Test Player", discord: "testplayer", ...duo, ...fields });

test("only exact one-time USD prices can be charged online", () => {
  const price = (text, service = "Individual coaching") => oneTimeCharge({ service, price: text });
  assert.deepEqual(price("$20 USD"), { unitAmount: 2000, minimum: 1, perSession: false });
  assert.deepEqual(price("$12.50 usd"), { unitAmount: 1250, minimum: 1, perSession: false });
  assert.deepEqual(price("$25 USD/Session"), { unitAmount: 2500, minimum: 1, perSession: true });
  assert.deepEqual(price(duo.packagePrice, "Coaching duo"), { unitAmount: 2500, minimum: 2, perSession: true });
  for (const text of ["Price on request", "$20", "$20 CAD", "$20-$30 USD", "From $20 USD", "$0 USD", "$20 USD/month",
    "$125 USD/week ($500 USD/mo)", "$25 USD/Session (0 Session Minimum)", "$20 USD or $30 USD", "", undefined]) {
    assert.equal(price(text), null, String(text));
  }
  assert.equal(price("$20 USD", "Team coaching"), null);
  assert.equal(price("$20 USD", "Monthly development plan"), null);
});

test("checkout charges the accepted price and reuses the open page", async t => {
  const world = setup(t);
  const lead = await newLead();
  const response = await open(lead);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "https://checkout.stripe.com/cs_test_1");
  const { form } = world.creates[0];
  assert.equal(form.get("line_items[0][price_data][unit_amount]"), "2500");
  assert.equal(form.get("line_items[0][price_data][currency]"), "usd");
  assert.equal(form.get("line_items[0][quantity]"), "2");
  assert.equal(form.get("line_items[0][adjustable_quantity][minimum]"), "2");
  assert.equal(form.get("automatic_tax[enabled]"), "false");
  assert.equal(form.get("payment_intent_data[metadata][leadId]"), lead.id);
  assert.equal([...form.keys()].some(key => key.startsWith("payment_method_types")), false);
  const { payment } = await readCoachingLead(lead.id);
  assert.deepEqual([payment.status, payment.amount, payment.sessions, payment.test], ["unpaid", 5000, 2, true]);

  assert.equal((await open(lead)).headers.get("location"), "https://checkout.stripe.com/cs_test_1");
  assert.equal(world.creates.length, 1);
});

test("a lost save after creating the checkout returns the same page on retry", async t => {
  const world = setup(t);
  const lead = await newLead();
  world.failSaves = 1;
  assert.match((await open(lead)).headers.get("location"), /booking=error/);
  assert.equal((await open(lead)).headers.get("location"), "https://checkout.stripe.com/cs_test_1");
  assert.equal(world.sessions.size, 1);
});

test("an expired checkout gets a new page, and a paid one never does", async t => {
  const world = setup(t);
  const lead = await newLead();
  await open(lead);
  Object.assign(world.sessions.get("cs_test_1"), { status: "expired" });
  assert.equal((await open(lead)).headers.get("location"), "https://checkout.stripe.com/cs_test_2");
  world.finish("cs_test_2");
  // The player is back from Stripe before the webhook arrives.
  assert.match((await open(lead)).headers.get("location"), /booking=paid/);
  assert.match((await open(lead)).headers.get("location"), /booking=paid/);
  await completed(world, "cs_test_2");
  assert.equal(world.sessions.size, 2);
  assert.equal(world.posts.length, 1, "Discord hears about the booking once");
});

test("unknown, declined, quoted and unconfigured payments never reach Stripe", async t => {
  const world = setup(t);
  const closed = await newLead();
  await updateCoachingLead(closed.id, { status: "Archived" });
  const quote = await newLead({ packagePrice: "Price on request" });
  for (const lead of [closed, quote, "00000000-0000-4000-8000-000000000000", "../x"]) {
    assert.match((await open(lead)).headers.get("location"), /booking=unavailable/);
  }
  globalThis.Netlify.env.delete("STRIPE_WEBHOOK_SECRET");
  assert.match((await open(await newLead())).headers.get("location"), /booking=unavailable/);
  assert.equal(world.creates.length, 0);
});

test("the coach's calendar opens only after payment", async t => {
  const world = setup(t);
  const coach = { id: "hq1", name: "Santana", publicCoachId: "santana", calLink: "https://cal.com/santana/tank" };
  const workspace = coaches => setWorkspace(world, { coaches });
  workspace([coach]);
  const lead = await newLead({ service: "Individual coaching", packageName: "Overwatch Tank Coaching", packagePrice: "$20 USD", preferredCoachId: "santana", preferredCoachName: "Santana" });
  assert.equal((await open(lead)).headers.get("location"), "https://checkout.stripe.com/cs_test_1");
  assert.equal(world.creates[0].form.get("line_items[0][adjustable_quantity][enabled]"), null);
  assert.equal(world.creates[0].form.get("success_url"), `${site}/api/book?lead=${lead.id}`);
  world.finish("cs_test_1");
  const calendar = `https://cal.com/santana/tank?metadata%5BleadId%5D=${lead.id}`;
  assert.equal((await open(lead)).headers.get("location"), calendar);
  assert.equal((await open(lead)).headers.get("location"), calendar);
  workspace([{ ...coach, calLink: "" }]);
  assert.match((await open(lead)).headers.get("location"), /booking=paid/);
  await updateCoachingLead(lead.id, { status: "Archived" });
  assert.match((await open(lead)).headers.get("location"), /booking=unavailable/);
});

test("a delayed payment waits, then opens the booking once it clears", async t => {
  const world = setup(t);
  const lead = await newLead();
  await open(lead);
  world.finish("cs_test_1");
  Object.assign(world.sessions.get("cs_test_1"), { payment_status: "unpaid" });
  world.sessions.get("cs_test_1").payment_intent.status = "processing";
  assert.match((await open(lead)).headers.get("location"), /booking=processing/);
  assert.equal(world.posts.length, 0);
  world.finish("cs_test_1");
  await deliver("checkout.session.async_payment_succeeded", world.sessions.get("cs_test_1"));
  assert.match((await open(lead)).headers.get("location"), /booking=paid/);
  assert.equal(world.posts.length, 1);
});

test("a Stripe outage returns the player to the site and keeps the lead", async t => {
  const world = setup(t);
  const lead = await newLead();
  world.stripeDown = true;
  assert.match((await open(lead)).headers.get("location"), /booking=error/);
  assert.equal((await readCoachingLead(lead.id)).payment, undefined);
});

test("a paid checkout is recorded once, with the sessions the player bought", async t => {
  const world = setup(t);
  const lead = await newLead();
  await open(lead);
  world.finish("cs_test_1", {}, 4);
  assert.equal((await completed(world, "cs_test_1")).status, 200);
  assert.equal((await completed(world, "cs_test_1")).status, 200);
  const { payment, status } = await readCoachingLead(lead.id);
  assert.deepEqual([payment.status, payment.amount, payment.sessions, status], ["paid", 10000, 4, "New"]);
  assert.equal(world.posts.length, 1);
  assert.match(world.posts[0].title, /^\[TEST\] New paid booking — Test Player$/);
});

test("a webhook that beats our own save still records the payment", async t => {
  const world = setup(t);
  const lead = await newLead();
  world.failSaves = 1;
  await open(lead);
  assert.equal((await readCoachingLead(lead.id)).payment, undefined);
  world.finish("cs_test_1");
  await completed(world, "cs_test_1");
  assert.equal((await readCoachingLead(lead.id)).payment.status, "paid");
});

test("refunds update the lead and a late paid event does not undo them", async t => {
  const world = setup(t);
  const lead = await newLead();
  await open(lead);
  world.finish("cs_test_1");
  await completed(world, "cs_test_1");
  world.finish("cs_test_1", { refunded: true, amount_refunded: 5000 });
  await deliver("charge.refunded", { id: "ch_1", payment_intent: "pi_cs_test_1" }, { id: "evt_2" });
  await completed(world, "cs_test_1", { id: "evt_late" });
  assert.equal((await readCoachingLead(lead.id)).payment.status, "refunded");
  assert.deepEqual(world.posts.map(post => post.title.split(" — ")[0]), ["[TEST] New paid booking", "[TEST] Payment refunded"]);
  assert.match((await open(lead)).headers.get("location"), /booking=unavailable/);
});

test("an old checkout expiring does not replace the paid one", async t => {
  const world = setup(t);
  const lead = await newLead();
  await open(lead);
  world.sessions.get("cs_test_1").status = "expired";
  await open(lead);
  world.finish("cs_test_2");
  await completed(world, "cs_test_2");
  await deliver("checkout.session.expired", world.sessions.get("cs_test_1"), { id: "evt_old" });
  const { payment } = await readCoachingLead(lead.id);
  assert.deepEqual([payment.sessionId, payment.status], ["cs_test_2", "paid"]);
});

test("the webhook rejects forged events and asks Stripe to retry failures", async t => {
  const world = setup(t);
  const lead = await newLead();
  await open(lead);
  world.finish("cs_test_1");
  assert.equal((await completed(world, "cs_test_1", { secret: "whsec_wrong" })).status, 400);
  assert.equal((await readCoachingLead(lead.id)).payment.status, "unpaid");
  world.stripeDown = true;
  assert.equal((await completed(world, "cs_test_1")).status, 500);
  world.stripeDown = false;
  world.failSaves = 1;
  assert.equal((await completed(world, "cs_test_1")).status, 500);
  assert.equal(world.posts.length, 0);
  assert.equal((await completed(world, "cs_test_1")).status, 200);
  assert.equal((await readCoachingLead(lead.id)).payment.status, "paid");
});

test("a checkout with no lead is retried only if money arrived", async t => {
  const world = setup(t);
  await open(await newLead());
  const session = world.sessions.get("cs_test_1");
  session.metadata.leadId = "00000000-0000-4000-8000-000000000001";
  session.status = "expired";
  assert.equal((await deliver("checkout.session.expired", session)).status, 200);
  world.finish("cs_test_1");
  assert.equal((await completed(world, "cs_test_1")).status, 500);
});

test("team subscriptions and invoices reach Discord once each", async t => {
  const world = setup(t);
  const subscription = {
    id: "cs_team", mode: "subscription", status: "complete", payment_status: "paid", amount_total: 50000, currency: "usd",
    metadata: { package: "Pro Package" }, custom_fields: [{ key: "team", text: { value: "Night Shift" } }, { key: "discord", text: { value: "captain" } }],
  };
  await deliver("checkout.session.completed", subscription, { id: "evt_team" });
  await deliver("checkout.session.completed", subscription, { id: "evt_team" });
  const invoice = { number: "HONE-1", customer_name: "Night Shift", amount_paid: 50000, amount_due: 50000, currency: "usd" };
  await deliver("invoice.paid", { ...invoice, billing_reason: "subscription_create" }, { id: "evt_first" });
  await deliver("invoice.paid", { ...invoice, billing_reason: "subscription_cycle" }, { id: "evt_month", livemode: true });
  await deliver("invoice.payment_failed", invoice, { id: "evt_fail" });
  await deliver("customer.subscription.deleted", { id: "sub_1", metadata: { package: "Pro Package" } }, { id: "evt_end" });
  assert.deepEqual(world.posts.map(post => post.title), [
    "[TEST] New team subscription — Pro Package", "Invoice paid — Night Shift",
    "[TEST] Invoice payment failed — Night Shift", "[TEST] Team subscription ended — Pro Package",
  ]);
  assert.deepEqual(world.posts[0].fields.map(field => field.value), ["Night Shift", "captain", "$500.00 USD"]);
});

const submit = fields => intake(new Request(`${site}/api/coaching-intake`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    name: "Test Player", discord: "testplayer", game: "Overwatch", rank: "Gold", role: "Support", service: "Coaching duo",
    coachingFocus: "Both", packageId: "duo:psev+ash", packagePrice: roster.coachingDuos[0].price,
    availability: "Weekends", goals: "Improve", consent: true, ...fields,
  }),
})).then(response => response.json());

test("a priced session goes to payment, and one without a price is a request", async t => {
  const world = setup(t);
  const paid = await submit({ goals: "", availability: "" });
  assert.match(world.posts[0].title, /^New booking — /);
  assert.equal(paid.checkoutUrl, `/api/book?lead=${paid.leadId}`);
  assert.ok(world.posts[0].fields.some(field => field.name === "Payment"));
  const request = { service: "Monthly development plan", packageId: "quote:Monthly development plan", packagePrice: "Price on request" };
  const quote = await submit(request);
  assert.equal(quote.ok, true);
  assert.equal(quote.checkoutUrl, undefined);
  assert.match(world.posts[1].title, /^New quote request — /);
  assert.match((await submit({ ...request, goals: " " })).error, /what you want to improve/);
  assert.equal(world.posts.length, 2);
  assert.equal((await (await openings(new Request(`${site}/api/coaching-openings`))).json()).payments, true);
});

test("without Stripe keys a booking is still saved as a request", async t => {
  const world = setup(t, bot);
  const result = await submit();
  assert.equal(result.ok, true);
  assert.equal(result.checkoutUrl, undefined);
  assert.equal(world.posts[0].fields.some(field => field.name === "Payment"), false);
  assert.equal((await (await openings(new Request(`${site}/api/coaching-openings`))).json()).payments, false);
  assert.equal((await webhook(new Request(`${site}/api/stripe-webhook`, { method: "POST", body: "{}" }))).status, 503);
});

test("the live site takes only a live key, and previews only a sandbox key", async t => {
  setup(t);
  const check = async (context, key) => {
    globalThis.Netlify.context = { deploy: { context } };
    globalThis.Netlify.env.set("STRIPE_SECRET_KEY", key);
    const { payments, livePayments } = await (await openings(new Request(`${site}/api/coaching-openings`))).json();
    return [payments, livePayments];
  };
  assert.deepEqual(await check("production", "rk_live_fixture"), [true, true]);
  assert.deepEqual(await check("production", "rk_test_fixture"), [false, false]);
  assert.deepEqual(await check("deploy-preview", "rk_test_fixture"), [true, false]);
  assert.deepEqual(await check("deploy-preview", "sk_live_fixture"), [false, false]);
});

test("Coach HQ gets a booking link but cannot mark a lead as paid", async t => {
  setup(t);
  const lead = await newLead();
  const response = await coachLeads(new Request(`${site}/api/coach-leads`, {
    method: "PUT", headers: { Authorization: "Bearer " + createSession() },
    body: JSON.stringify({ id: lead.id, status: "Contacted", payment: { status: "paid" }, packagePrice: "$1 USD" }),
  }));
  const { lead: updated } = await response.json();
  assert.equal(updated.paymentUrl, `${site}/api/book?lead=${lead.id}`);
  const saved = await readCoachingLead(lead.id);
  assert.deepEqual([saved.status, saved.payment, saved.packagePrice, saved.paymentUrl], ["Contacted", undefined, duo.packagePrice, undefined]);
});
