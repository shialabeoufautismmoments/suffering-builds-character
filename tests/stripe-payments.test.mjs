import assert from "node:assert/strict";
import test from "node:test";
import { setEnvironmentContext } from "@netlify/blobs";
import Stripe from "stripe";
import { oneTimeCharge } from "../apps/shared/coaching-packages.mjs";
import clientWorkspace from "../netlify/functions/client-workspace.mjs";
import coachLeads from "../netlify/functions/coach-leads.mjs";
import coachWorkspace from "../netlify/functions/coach-workspace.mjs";
import book from "../netlify/functions/book.mjs";
import intake from "../netlify/functions/coaching-intake.mjs";
import openings from "../netlify/functions/coaching-openings.mjs";
import sessionCheckout from "../netlify/functions/session-checkout.mjs";
import webhook from "../netlify/functions/stripe-webhook.mjs";
import { createSession } from "../netlify/lib/coach-auth.mjs";
import { createCoachingLead, readCoachingLead, updateCoachingLead } from "../netlify/lib/coaching-leads.mjs";
import { catalog } from "../netlify/lib/coaching-catalog.mjs";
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
    if (method === "POST" && url.pathname.endsWith("/expire")) {
      const session = world.sessions.get(url.pathname.split("/").at(-2));
      if (session.status !== "open") return Response.json({ error: { type: "invalid_request_error", message: "Not open" } }, { status: 400 });
      session.status = "expired";
      return Response.json(session);
    }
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
          url: `https://checkout.stripe.com/${id}`, metadata: Object.fromEntries([...form].filter(([name]) => name.startsWith("metadata[")).map(([name, value]) => [name.slice(9, -1), value])),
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

/* -- Several sessions at once ------------------------------------------------ */
test("a lead is charged for the number of sessions it asked for", async t => {
  const world = setup(t);
  const lead = await newLead({ sessionCount: 5 });
  await open(lead);
  const { form } = world.creates[0];
  assert.equal(form.get("line_items[0][quantity]"), "5");
  assert.equal(form.get("line_items[0][adjustable_quantity][minimum]"), "2");
  assert.equal(form.get("line_items[0][adjustable_quantity][maximum]"), "52");
  assert.match(form.get("custom_text[submit][message]"), /first session.*refund of that session/);
  const { payment } = await readCoachingLead(lead.id);
  assert.deepEqual([payment.amount, payment.sessions], [12500, 5]);

  // Never below the minimum, and a flat price is sold once.
  await open(await newLead({ sessionCount: 1 }));
  assert.equal(world.creates[1].form.get("line_items[0][quantity]"), "2");
  await open(await newLead({ service: "Individual coaching", packageName: "Pack", packagePrice: "$100 USD", sessionCount: 4 }));
  assert.equal(world.creates[2].form.get("line_items[0][quantity]"), "1");
});

test("changing the count replaces an unpaid checkout, but never a paid one", async t => {
  const world = setup(t);
  const lead = await newLead({ sessionCount: 3 });
  await open(lead);
  await updateCoachingLead(lead.id, { sessionCount: 6 });
  assert.equal((await open(lead)).headers.get("location"), "https://checkout.stripe.com/cs_test_2");
  assert.equal(world.sessions.get("cs_test_1").status, "expired");
  assert.equal(world.sessions.get("cs_test_2").amount_total, 15000);
  await deliver("checkout.session.expired", world.sessions.get("cs_test_1"), { id: "evt_old" });
  assert.equal((await readCoachingLead(lead.id)).payment.sessionId, "cs_test_2");
  world.finish("cs_test_2");
  await updateCoachingLead(lead.id, { sessionCount: 2 });
  assert.match((await open(lead)).headers.get("location"), /booking=paid/);
  assert.equal(world.sessions.size, 2);

  // Checkouts opened before this field existed stay valid.
  const old = await newLead();
  await open(old);
  delete world.sessions.get("cs_test_3").metadata.sessionCount;
  assert.equal((await open(old)).headers.get("location"), "https://checkout.stripe.com/cs_test_3");
});

test("the booking form checks the session count", async t => {
  const world = setup(t);
  const { leadId } = await submit({ sessionCount: "4" });
  assert.equal((await readCoachingLead(leadId)).sessionCount, 4);
  assert.equal(world.posts[0].fields.find(field => field.name === "Sessions").value, "4");
  assert.match((await submit({ sessionCount: "1" })).error, /starts at 2 sessions/);
  for (const sessionCount of ["0", "53", "2.5", "-1", "", null, {}]) {
    assert.match((await submit({ sessionCount })).error, /whole number of sessions/, String(sessionCount));
  }
  assert.equal((await readCoachingLead((await submit()).leadId)).sessionCount, 2, "older forms start at the minimum");
});

/* -- Discounts for several sessions ------------------------------------------ */
const steps = [{ sessions: 5, percentOff: 10, unitAmount: 2250 }, { sessions: 10, percentOff: 20, unitAmount: 2000 }];
function discountDuo(t) {
  const item = catalog.find(({ id }) => id === "duo:psev+ash");
  const before = item.discounts;
  t.after(() => { item.discounts = before; });
  item.discounts = steps;
}
const line = ({ form }) => ["quantity", "price_data][unit_amount", "price_data][product_data][description", "adjustable_quantity][enabled"]
  .map(name => form.get(`line_items[0][${name}]`));

test("a booking is charged the discount for its number of sessions", async t => {
  const world = setup(t);
  discountDuo(t);
  const { leadId } = await submit({ sessionCount: "5", unitAmount: 2250 });
  assert.equal(world.posts[0].fields.find(field => field.name === "Sessions").value, "5 · 10% off");
  await open(leadId);
  assert.deepEqual(line(world.creates[0]), ["5", "2250", "Includes 10% off for buying 5 sessions", null]);

  // A coach can change the number until it's paid, and the right discount follows.
  for (const [sessionCount, expected] of [[12, ["12", "2000", "Includes 20% off for buying 12 sessions", null]], [3, ["3", "2500", null, null]]]) {
    await updateCoachingLead(leadId, { sessionCount, packageDiscounts: [{ sessions: 2, percentOff: 90, unitAmount: 1 }] });
    await open(leadId);
    assert.deepEqual(line(world.creates.at(-1)), expected);
  }
});

test("a booking keeps the discount it was offered, and never charges a total the player didn't see", async t => {
  const world = setup(t);
  discountDuo(t);
  const item = catalog.find(({ id }) => id === "duo:psev+ash");
  const { leadId } = await submit({ sessionCount: "5", unitAmount: 2250 });
  item.discounts = [];
  assert.match((await submit({ sessionCount: "5", unitAmount: 2250 })).error, /Check your coaching package and price/);
  assert.equal((await submit({ sessionCount: "5" })).ok, true, "forms loaded before discounts existed still work");
  await open(leadId);
  assert.equal(world.sessions.get("cs_test_1").amount_total, 11250);
  world.finish("cs_test_1");
  await completed(world, "cs_test_1");
  const { payment } = await readCoachingLead(leadId);
  assert.deepEqual([payment.status, payment.amount, payment.sessions], ["paid", 11250, 5]);
});

test("a flat package is sold once, with the refund rule for each of its sessions", async t => {
  const world = setup(t);
  await open(await newLead({ service: "Individual coaching", packageName: "Bootcamp", packagePrice: "$200 USD" }));
  assert.deepEqual(line(world.creates[0]), ["1", "20000", null, null]);
  assert.match(world.creates[0].form.get("custom_text[submit][message]"), /a session for a full refund of that session/);
});

/* -- Clients buying more sessions -------------------------------------------- */
const code = "HONE-1";
const campPrice = oneTimeCharge(catalog.find(item => item.id === "guide:overwatchbundle")).unitAmount;
const player = { id: "c1", name: "Player", clientCode: code, game: "Overwatch 2", coachId: "hq1", coachIds: ["hq1", "hq2"], discord: "player" };
const team = [{ id: "hq1", name: "Santana", publicCoachId: "santana" }, { id: "hq2", name: "psev" }];
const readWorkspace = world => JSON.parse(world.blobs.get("/fixture/site:coachsbc-workspace/shared/team-workspace-v2").body);
const view = async () => (await (await clientWorkspace(new Request(`${site}/api/client-workspace`, { headers: { "x-client-code": code } }))).json()).data;
const ask = async item => {
  const response = await clientWorkspace(new Request(`${site}/api/client-workspace`, {
    method: "PUT", body: JSON.stringify({ code, changes: { sessionRequests: [item] } }),
  }));
  return { status: response.status, ...await response.json() };
};
const pay = async (requestId, as = code) => {
  const response = await sessionCheckout(new Request(`${site}/api/session-checkout`, { method: "POST", body: JSON.stringify({ code: as, requestId }) }));
  return { code: response.status, ...await response.json() };
};
const buy = (fields = {}) => ask({ id: "r1", packageId: "duo:psev+ash", unitAmount: 2500, sessionCount: 4, consent: true, preferredTimes: "Tuesdays", ...fields });

test("clients are offered the public packages for their game and coaches", async t => {
  const world = setup(t);
  setWorkspace(world, { coaches: team, clients: [player] });
  const { client } = await view();
  assert.deepEqual(client.assignedCoachNames, ["Santana", "psev"]);
  assert.deepEqual(client.offers.map(offer => [offer.id, offer.unitAmount, offer.minimum, offer.maximum, offer.coachNames, offer.coachId]), [
    ["guide:owtank", 2000, 1, 52, ["Santana"], "hq1"], ["guide:overwatchbundle", campPrice, 1, 1, ["psev"], "hq2"], ["duo:psev+ash", 2500, 2, 52, [], ""],
  ]);
  // Not their coach, and not open to new players.
  setWorkspace(world, { coaches: team, clients: [{ ...player, coachId: "hq2", coachIds: ["hq2"] }] });
  assert.deepEqual((await view()).client.offers.map(offer => offer.id), ["guide:overwatchbundle", "duo:psev+ash"]);
  for (const changes of [{ game: "Valorant" }, { archivedAt: "2026-01-01" }]) {
    setWorkspace(world, { coaches: team, clients: [{ ...player, ...changes }] });
    assert.deepEqual((await view()).client.offers, []);
  }
  setWorkspace(world, { coaches: team, clients: [player] });
  globalThis.Netlify.env.delete("STRIPE_SECRET_KEY");
  assert.deepEqual((await view()).client.offers, []);
  assert.equal((await pay("r1")).code, 503);
});

test("a client buys several sessions once, and they land in their package", async t => {
  const world = setup(t);
  setWorkspace(world, { coaches: team, clients: [player], cloud: { revision: 7 } });
  const saved = await buy();
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.data.client.sessionRequests[0].paidAt, saved.data.client.packages], ["", []]);
  assert.deepEqual(await pay("r1"), { code: 200, url: "https://checkout.stripe.com/cs_test_1" });
  assert.deepEqual(await pay("r1"), { code: 200, url: "https://checkout.stripe.com/cs_test_1" });
  const { form } = world.creates[0];
  assert.equal(world.creates.length, 1);
  assert.deepEqual([form.get("line_items[0][quantity]"), form.get("line_items[0][price_data][unit_amount]")], ["4", "2500"]);
  assert.equal(form.get("line_items[0][adjustable_quantity][enabled]"), null);
  assert.equal(form.get("success_url"), `${site}/apps/client/?checkout=success`);

  world.finish("cs_test_1");
  // The client's return and repeated webhooks record it once between them.
  assert.equal((await pay("r1")).status, "paid");
  await completed(world, "cs_test_1");
  await completed(world, "cs_test_1", { id: "evt_again" });
  const [client] = readWorkspace(world).clients;
  assert.equal(client.packages.length, 1);
  const { total, used, price, paid, status } = client.packages[0];
  assert.deepEqual([total, used, price, paid, status], [4, 0, 100, true, "paid"]);
  assert.ok(client.sessionRequests[0].paidAt);
  assert.equal(client.sessionRequests[0].acceptedPolicies.terms, "2026-12-19");
  assert.equal((await view()).client.sessionsRemaining, 4);
  assert.deepEqual(world.posts.map(post => post.title), ["[TEST] Client bought sessions — Player"]);
  assert.equal(world.posts[0].fields.find(field => field.name === "Sessions").value, "4");
});

test("a client gets the same discount, at the price on their screen", async t => {
  const world = setup(t);
  discountDuo(t);
  setWorkspace(world, { coaches: team, clients: [player] });
  assert.deepEqual((await view()).client.offers.at(-1).discounts, steps);
  assert.match((await buy({ sessionCount: 10 })).error, /prices have changed/);
  const saved = await buy({ sessionCount: 10, unitAmount: 2000 });
  assert.equal(saved.data.client.sessionRequests[0].unitAmount, 2000);
  await pay("r1");
  assert.deepEqual(line(world.creates[0]), ["10", "2000", "Includes 20% off for buying 10 sessions", null]);
  world.finish("cs_test_1");
  await completed(world, "cs_test_1");
  const [{ packages: [bought] }] = readWorkspace(world).clients;
  assert.deepEqual([bought.total, bought.price], [10, 200]);
});

test("a client who buys the Bootcamp gets its linked template and every session in it", async t => {
  const world = setup(t);
  const packageTemplates = [{ id: "t1", name: "Bootcamp", total: 8, price: 200, websitePackageId: "guide:overwatchbundle" },
    { id: "t2", name: "Wrong", total: 30, websitePackageId: "duo:psev+ash" }];
  setWorkspace(world, { coaches: team, clients: [player], packageTemplates });
  const before = readWorkspace(world);
  const offers = (await view()).client.offers;
  assert.deepEqual(offers.map(offer => offer.template?.total), [undefined, 8, undefined], "a per-session package keeps its own count");

  const saved = await buy({ packageId: "guide:overwatchbundle", unitAmount: campPrice, sessionCount: 1 });
  assert.equal(saved.data.client.sessionRequests[0].sessionsIncluded, 8);
  // What they were sold doesn't change if a coach edits the template before they pay.
  const edited = readWorkspace(world);
  edited.packageTemplates[0].total = 2;
  setWorkspace(world, edited);
  await pay("r1");
  assert.deepEqual(line(world.creates[0]), ["1", String(campPrice), null, null]);
  world.finish("cs_test_1");
  await completed(world, "cs_test_1");
  await completed(world, "cs_test_1", { id: "evt_again" });

  const check = () => {
    const [client] = readWorkspace(world).clients;
    assert.equal(client.packages.length, 1);
    const { name, total, used, price, paid, templateId } = client.packages[0];
    assert.deepEqual([name, total, used, price, paid, templateId], ["[TEST] Bootcamp", 8, 0, campPrice / 100, true, "t1"]);
    assert.equal(client.sessionRequests.find(item => item.id === "r1").sessionCount, 8);
  };
  check();
  assert.equal((await view()).client.sessionsRemaining, 8);
  assert.equal(world.posts[0].fields.find(field => field.name === "Sessions").value, "8");

  // An HQ tab that still has the unpaid request.
  const stale = { ...before, clients: [{ ...player, sessionRequests: [{ ...edited.clients[0].sessionRequests[0] }] }] };
  await coachWorkspace(new Request(`${site}/api/coach-workspace`, {
    method: "PUT", headers: { Authorization: "Bearer " + createSession() },
    body: JSON.stringify({ data: stale, baseRevision: readWorkspace(world).cloud.revision }),
  }));
  check();
});

test("a purchase needs a current price, a valid count and consent", async t => {
  const world = setup(t);
  setWorkspace(world, { coaches: team, clients: [player] });
  assert.match((await buy({ unitAmount: 100 })).error, /prices have changed/);
  assert.match((await buy({ packageId: "guide:dlgamesense", unitAmount: 1500 })).error, /prices have changed/);
  assert.match((await buy({ sessionCount: 1 })).error, /starts at 2 sessions/);
  assert.match((await buy({ sessionCount: 60 })).error, /1 to 52/);
  assert.match((await buy({ consent: false })).error, /Agree to the terms/);
  assert.equal(readWorkspace(world).clients[0].sessionRequests, undefined);
  // A plain request can't be paid, and neither can someone else's.
  await ask({ id: "plain", message: "Hi", sessionCount: 3, purchasePackage: true, paidAt: "2026-01-01" });
  const [plain] = readWorkspace(world).clients[0].sessionRequests;
  assert.deepEqual([plain.sessionCount, plain.purchasePackage, plain.paidAt], [3, undefined, undefined]);
  assert.equal((await pay("plain")).code, 404);
  await buy();
  assert.equal((await pay("r1", "WRONG")).code, 404);
  assert.equal((await pay("r1", "")).code, 404);
  assert.equal(world.creates.length, 0);
});

test("refunding a client purchase removes what is left, and an HQ save can't undo it", async t => {
  const world = setup(t);
  setWorkspace(world, { coaches: team, clients: [player] });
  const before = readWorkspace(world);
  await buy();
  await pay("r1");
  world.finish("cs_test_1");
  await completed(world, "cs_test_1");
  const save = async data => coachWorkspace(new Request(`${site}/api/coach-workspace`, {
    method: "PUT", headers: { Authorization: "Bearer " + createSession() },
    body: JSON.stringify({ data, baseRevision: readWorkspace(world).cloud.revision }),
  }));

  // An HQ tab that never saw the purchase.
  await save({ ...before, clients: [{ ...player, rank: "Diamond" }] });
  let [client] = readWorkspace(world).clients;
  assert.deepEqual([client.rank, client.packages[0].total, Boolean(client.sessionRequests[0].paidAt)], ["Diamond", 4, true]);

  // Coaches own the count. Stripe owns the money.
  const edited = readWorkspace(world);
  Object.assign(edited.clients[0].packages[0], { total: 3, used: 1, price: 1, paid: false });
  edited.clients[0].sessionRequests[0].status = "dismissed";
  await save(edited);
  [client] = readWorkspace(world).clients;
  assert.deepEqual([client.packages[0].total, client.packages[0].used, client.packages[0].price, client.packages[0].paid], [3, 1, 100, true]);
  assert.equal(client.sessionRequests[0].status, "dismissed");

  world.finish("cs_test_1", { amount_refunded: 2500 });
  await deliver("charge.refunded", { id: "ch_1", payment_intent: "pi_cs_test_1" }, { id: "evt_part" });
  [client] = readWorkspace(world).clients;
  assert.deepEqual([client.packages[0].status, client.packages[0].price, client.packages[0].total], ["partly refunded", 75, 3]);
  world.finish("cs_test_1", { amount_refunded: 10000, refunded: true });
  await deliver("charge.refunded", { id: "ch_1", payment_intent: "pi_cs_test_1" }, { id: "evt_full" });
  await save(edited);
  [client] = readWorkspace(world).clients;
  assert.deepEqual([client.packages[0].status, client.packages[0].price, client.packages[0].total], ["refunded", 0, 1]);
  assert.equal((await view()).client.sessionsRemaining, 0);
  assert.deepEqual(world.posts.map(post => post.title.split(" — ")[0]),
    ["[TEST] Client bought sessions", "[TEST] Payment partly refunded", "[TEST] Payment refunded"]);
});

test("an expired client checkout opens a new page, and a removed client's payment is reported", async t => {
  const world = setup(t);
  setWorkspace(world, { coaches: team, clients: [player] });
  await buy();
  await pay("r1");
  world.sessions.get("cs_test_1").status = "expired";
  assert.equal((await pay("r1")).url, "https://checkout.stripe.com/cs_test_2");
  world.finish("cs_test_2");
  setWorkspace(world, { coaches: team, clients: [] });
  assert.equal((await completed(world, "cs_test_2")).status, 200);
  assert.match(world.posts[0].title, /removed client/);
});
