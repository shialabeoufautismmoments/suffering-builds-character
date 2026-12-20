import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../apps/client/session-booking.js", import.meta.url), "utf8");
const event = { preventDefault() {} };
const tank = { id: "guide:owtank", name: "Tank <Coaching>", coachNames: ["Santana"], unitAmount: 2000, minimum: 1, maximum: 52 };
const duo = { id: "duo:psev+ash", name: "psev + Ash", coachNames: [], unitAmount: 2500, minimum: 2, maximum: 52 };
const pack = { id: "individual:Pack", name: "Pack", coachNames: [], unitAmount: 10000, minimum: 1, maximum: 1 };

function harness(offers = [tank, duo, pack]) {
  const requests = [], payments = [], redirects = [], notices = [], synced = [];
  const client = { offers, sessionRequests: requests, packages: [] };
  const field = value => ({ value, get valueAsNumber() { return this.value === "" ? NaN : Number(this.value); } });
  const fields = { "sr-count": field(3), "sr-times": field("Tuesday"), "sr-message": field(""), "sr-consent": { checked: true } };
  const state = { code: "TEST-CODE", data: { client } };
  const picked = { value: "" };
  const storage = new Map();
  const api = {
    async workspacePut(code, { changes }) {
      assert.equal(code, state.code);
      const [{ consent, ...request }] = changes.sessionRequests;
      assert.equal(consent, true);
      requests.push({ ...request, purchasePackage: true, packageName: "Package", status: "open" });
      return { data: state.data };
    },
    workspaceGet: async () => ({ data: state.data }),
    async sessionCheckout(code, requestId) {
      payments.push(requestId);
      return { url: "https://checkout.stripe.com/fixture" };
    },
  };
  const page = { href: "https://site.test/apps/client/" };
  const booking = vm.runInNewContext(source + "\nBooking", {
    window: { clientApi: api }, State: state, uid: () => "test-request", fmt: String, URL,
    E: value => String(value).replace(/</g, "&lt;"),
    client: () => client, sessionRequests: () => requests, packages: () => client.packages,
    document: { getElementById: id => fields[id] ||= {}, querySelector: () => picked },
    location: { get href() { return page.href; }, assign: url => redirects.push(url) },
    history: { replaceState: (state, title, url) => { page.href = String(url); } },
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    syncChanges: changes => synced.push(...changes.sessionRequests),
    toast: message => notices.push(message), renderShell() {},
  });
  return { booking, picked, fields, api, requests, synced, notices, payments, redirects, page, state };
}

test("asking for several sessions doesn't start a purchase", async () => {
  const { booking, fields, synced, payments, notices } = harness([]);
  assert.doesNotMatch(booking.render(), /sr-picker|Buy/);
  await booking.submit(event);
  assert.deepEqual([synced[0].sessionCount, synced[0].packageId], [3, undefined]);
  for (const count of [1.5, 0, 53, ""]) {
    fields["sr-count"].value = count;
    await booking.submit(event);
  }
  assert.equal(synced.length, 1);
  assert.equal(notices.length, 4);
  assert.equal(payments.length, 0);
});

test("packages show their price, coach and minimum, and the total follows the count", () => {
  const { booking, picked, fields } = harness();
  const html = booking.render();
  assert.match(html, /Buy Tank &lt;Coaching>/);
  assert.match(html, /\$20 USD a session · with Santana/);
  assert.match(html, /\$25 USD a session · 2 session minimum/);
  assert.match(html, /<small>\$100 USD<\/small>/);

  picked.value = tank.id;
  booking.update(true);
  assert.equal(fields["sr-total"].textContent, "3 sessions × $20 USD = $60 USD");
  assert.equal(fields["sr-consent"].required, true);
  fields["sr-count"].value = 1;
  picked.value = duo.id;
  booking.update(true);
  assert.equal(fields["sr-total"].textContent, "2 sessions × $25 USD = $50 USD");
  fields["sr-count"].value = 1;
  booking.update();
  assert.match(fields["sr-total"].textContent, /between 2 and 52/);
  picked.value = pack.id;
  fields["sr-count"].value = 5;
  booking.update(true);
  assert.equal(fields["sr-count"].disabled, true);
  assert.equal(fields["sr-total"].textContent, "1 session × $100 USD = $100 USD");
  picked.value = "";
  booking.update(true);
  assert.equal(fields["sr-consent"].required, false);
  assert.equal(fields["sr-send"].textContent, "Send request");
});

test("a discount shows with its package and applies from the right number of sessions", async () => {
  const deal = { ...tank, discounts: [{ sessions: 5, percentOff: 10, unitAmount: 1800 }, { sessions: 10, percentOff: 15, unitAmount: 1700 }] };
  const { booking, picked, fields, requests } = harness([deal]);
  assert.match(booking.render(), /\$20 USD a session · with Santana · 10% off 5 or more · 15% off 10 or more/);
  picked.value = deal.id;
  for (const [count, total] of [[4, "4 sessions × $20 USD = $80 USD"], [5, "5 sessions × $18 USD = $90 USD (10% off)"], [10, "10 sessions × $17 USD = $170 USD (15% off)"]]) {
    fields["sr-count"].value = count;
    booking.update();
    assert.equal(fields["sr-total"].textContent, total);
  }
  await booking.submit(event);
  assert.equal(requests[0].unitAmount, 1700);
  assert.match(booking.history(), /Pay \$170 USD/);
});

test("a package sold once shows the sessions in it, and its count doesn't carry over", async () => {
  const camp = { ...pack, id: "guide:camp", name: "Bootcamp", unitAmount: 20000, template: { id: "t1", name: "Bootcamp", total: 8 } };
  const { booking, picked, fields, requests } = harness([camp, tank]);
  assert.match(booking.render(), /<small>\$200 USD · 8 sessions<\/small>/);
  picked.value = camp.id;
  booking.update(true);
  assert.deepEqual([fields["sr-count"].value, fields["sr-count"].disabled, fields["sr-total"].textContent], [8, true, "8 sessions for $200 USD"]);
  picked.value = tank.id;
  booking.update(true);
  assert.equal(fields["sr-total"].textContent, "1 session × $20 USD = $20 USD");
  picked.value = camp.id;
  booking.update(true);
  await booking.submit(event);
  assert.deepEqual([requests[0].sessionCount, requests[0].unitAmount], [1, 20000]);
  requests[0].sessionsIncluded = 8;
  assert.match(booking.history(), /8 sessions · Package/);
  assert.match(booking.history(), /Pay \$200 USD/);
});

test("a purchase is saved, then opens Stripe, and can be finished later", async () => {
  const { booking, picked, requests, payments, redirects } = harness();
  picked.value = tank.id;
  await booking.submit(event);
  assert.deepEqual([requests[0].sessionCount, requests[0].packageId, requests[0].unitAmount], [3, tank.id, 2000]);
  assert.deepEqual(redirects, ["https://checkout.stripe.com/fixture"]);
  assert.match(booking.history(), /Not paid yet/);
  assert.match(booking.history(), /Pay \$60 USD/);
  await booking.pay(requests[0].id, {});
  assert.equal(requests.length, 1);
  assert.deepEqual(payments, ["test-request", "test-request"]);
});

test("coming back from Stripe confirms the payment before showing it", async () => {
  const { booking, picked, requests, payments, page, api } = harness();
  picked.value = tank.id;
  await booking.submit(event);
  page.href = "https://site.test/apps/client/?checkout=success";
  await booking.handleReturn();
  assert.equal(page.href, "https://site.test/apps/client/");
  assert.equal(payments.length, 2);
  assert.match(booking.notice(), /confirming your payment/);
  assert.match(booking.history(), /Confirming payment/);
  assert.doesNotMatch(booking.history(), /data-request/);

  Object.assign(requests[0], { paidAt: "2026-12-20", scheduledCount: 2 });
  assert.match(booking.notice(), /Payment received/);
  assert.match(booking.history(), /2 of 3 scheduled/);
  assert.doesNotMatch(booking.history(), /data-request/);
  requests[0].scheduledCount = 3;
  assert.match(booking.history(), />Scheduled</);

  api.sessionCheckout = async () => { throw new Error("offline"); };
  page.href = "https://site.test/apps/client/?checkout=cancelled";
  await booking.handleReturn();
  assert.equal(payments.length, 2);
});

test("a purchase stops if it can't be saved or the page isn't Stripe's", async () => {
  const { booking, api, picked, payments, requests, notices, redirects, state } = harness();
  picked.value = tank.id;
  const save = api.workspacePut;
  api.workspacePut = async () => { throw new Error("Offline"); };
  await booking.submit(event);
  assert.deepEqual([notices, requests.length, payments.length], [["Offline"], 0, 0]);
  api.workspacePut = save;
  api.sessionCheckout = async () => ({ url: "https://evil.test/" });
  await booking.submit(event);
  assert.match(notices[1], /couldn’t open checkout/);
  assert.deepEqual(redirects, []);
  assert.equal(state.busy, false);
});
