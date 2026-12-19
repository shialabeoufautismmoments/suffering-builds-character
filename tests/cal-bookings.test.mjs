import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { setEnvironmentContext } from "@netlify/blobs";
import { calBookingUrl, calEventSlug } from "../apps/shared/cal-link.mjs";
import coachCal from "../netlify/functions/coach-cal.mjs";
import { createSession } from "../netlify/lib/coach-auth.mjs";
import { coachBookingUrl, ingestBookings, syncBookings } from "../netlify/lib/cal-bookings.mjs";

const now = new Date("2026-12-19T15:00:00.000Z");
const options = { timeZone: "America/Regina", now }; // UTC-6 all year
const host = { id: 7, username: "ash" };
const booking = (fields = {}) => ({
  uid: "book1", status: "accepted", title: "Coaching with Ash", start: "2026-12-22T00:30:00.000Z",
  hosts: [host], eventType: { id: 1, slug: "coaching" }, attendees: [{ name: "Riley" }], metadata: {}, ...fields,
});
const workspace = (fields = {}) => ({
  coaches: [{ id: "hq-ash", name: "Ash", calLink: "https://cal.com/ash/coaching" }], clients: [], scheduled: [], ...fields,
});
const ingest = (data, bookings) => ingestBookings(data, { coachId: "hq-ash", accountId: 7, bookings }, options);

test("coaches can paste any public form of their Cal.com link", () => {
  for (const link of ["ash/coaching", "cal.com/ash/coaching", " https://cal.com/ash/coaching/?month=2026-12#x ", "http://cal.com/ash/coaching"]) {
    assert.equal(calBookingUrl(link), "https://cal.com/ash/coaching");
  }
  assert.equal(calBookingUrl("https://hone.cal.com/ash/coaching"), "https://hone.cal.com/ash/coaching");
  for (const link of ["", "https://cal.com", "https://app.cal.com/event-types/12", "https://calendly.com/ash", "calendly.com/ash",
    "https://cal.com.evil.test/ash", "https://evil.test/cal.com/ash", "https://cal.com@evil.test/ash", "javascript:alert(1)"]) {
    assert.equal(calBookingUrl(link), "", link);
  }
  assert.equal(calEventSlug("cal.com/ash/coaching"), "coaching");
  assert.equal(calEventSlug("cal.com/team/hone/duo"), "duo");
  assert.equal(calEventSlug("cal.com/ash"), "");
});

test("an applicant is sent to the chosen coach's link with the application reference", () => {
  const data = workspace({ coaches: [
    { id: "a", name: "Coach Sev", publicCoachId: "psev", calLink: "https://cal.com/psev/aim" },
    { id: "b", name: " ash ", calLink: "https://cal.com/ash/coaching" },
    { id: "c", name: "Eff0rt", publicCoachId: "", calLink: "https://cal.com/effort" },
  ] });
  const psev = new URL(coachBookingUrl(data, { id: "psev", name: "psev" }, "lead-1"));
  assert.equal(psev.origin + psev.pathname, "https://cal.com/psev/aim");
  assert.equal(psev.searchParams.get("metadata[leadId]"), "lead-1");
  assert.match(coachBookingUrl(data, { id: "ash", name: "Ash" }, "x"), /^https:\/\/cal\.com\/ash\/coaching\?/);
  assert.equal(coachBookingUrl(data, { id: "effort", name: "Eff0rt" }, "x"), "", "a coach set as not on the form is not linked");
  assert.equal(coachBookingUrl(null, { id: "ash", name: "Ash" }, "x"), "");
});

test("a booking joins the coach's schedule in team time and a repeat sync changes nothing", () => {
  const data = workspace();
  assert.equal(ingest(data, [booking()]), 1);
  const [item] = data.scheduled;
  assert.deepEqual([item.date, item.time, item.timeZone], ["2026-12-21", "18:30", "America/Regina"]);
  assert.deepEqual([item.coachId, item.guestName, item.clientId, item.done], ["hq-ash", "Riley", "", false]);
  assert.equal(ingest(data, [booking()]), 0);
  assert.equal(data.scheduled.length, 1);
});

test("other event types, unconfirmed requests and meetings the coach attends stay out", () => {
  const data = workspace();
  assert.equal(ingest(data, [
    booking({ uid: "a", eventType: { slug: "job-interview" } }),
    booking({ uid: "b", status: "pending" }),
    booking({ uid: "c", hosts: [{ id: 99 }] }),
    booking({ uid: "d", status: "cancelled" }),
  ]), 0);
  assert.deepEqual(data.scheduled, []);
});

test("bookings link to the converted applicant, or to one exact name match", () => {
  const clients = [
    { id: "c1", name: "Riley", leadId: "lead-1" }, { id: "c2", name: "Sam" }, { id: "c3", name: "Kai" }, { id: "c4", name: "kai" },
  ];
  const data = workspace({ clients });
  ingest(data, [
    booking({ uid: "a", metadata: { leadId: "lead-1" }, attendees: [{ name: "Someone" }] }),
    booking({ uid: "b", metadata: { leadId: "lead-2" }, attendees: [{ name: "Sam" }] }),
    booking({ uid: "c", attendees: [{ name: "sam" }] }),
    booking({ uid: "d", attendees: [{ name: "Kai" }] }),
  ]);
  assert.deepEqual(data.scheduled.map(item => item.clientId), ["c1", "", "c2", ""]);
});

test("rescheduling moves the session and keeps the coach's client and notes", () => {
  const data = workspace();
  ingest(data, [booking()]);
  Object.assign(data.scheduled[0], { clientId: "c9", notes: "Bring the Ilios replay" });
  const moves = [
    booking({ status: "cancelled", rescheduledToUid: "book2" }),
    booking({ uid: "book2", status: "cancelled", rescheduledFromUid: "book1" }),
    booking({ uid: "book3", rescheduledFromUid: "book2", start: "2026-12-23T01:00:00.000Z" }),
  ];
  assert.equal(ingest(data, moves), 1);
  assert.equal(data.scheduled.length, 1);
  const [item] = data.scheduled;
  assert.deepEqual([item.calUid, item.date, item.time, item.clientId, item.notes, item.done],
    ["book3", "2026-12-22", "19:00", "c9", "Bring the Ilios replay", false]);
  assert.equal(ingest(data, moves), 0);
});

test("a cancellation stops the session, and finished or removed sessions are left alone", () => {
  const data = workspace();
  ingest(data, [booking(), booking({ uid: "kept" }), booking({ uid: "removed" })]);
  data.scheduled[1].done = true;
  Object.assign(data.scheduled[2], { done: true, hidden: true });
  assert.equal(ingest(data, [booking({ status: "cancelled" }), booking({ uid: "kept", status: "cancelled" }), booking({ uid: "removed" })]), 1);
  assert.equal(data.scheduled[0].cancelled, true);
  assert.equal(data.scheduled[1].cancelled, undefined);
  assert.equal(data.scheduled.length, 3);
});

function fixture(t, { calStatus = 200, bookings = [booking()], conflicts = 0 } = {}) {
  const edgeURL = "https://blobs.test";
  setEnvironmentContext({ edgeURL, uncachedEdgeURL: edgeURL, siteID: "fixture", token: "test" });
  process.env.COACH_SESSION_SECRET = "test-secret";
  const state = { calStatus, blobs: new Map(), version: 1, calls: [], conflicts };
  const key = path => path.split("/").slice(3).join("/");
  state.blobs.set("shared/team-workspace-v2", JSON.stringify({ ...workspace(), cloud: { revision: 4 } }));
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    if (url.hostname === "api.cal.com") {
      state.calls.push(url);
      assert.equal(headers.get("authorization"), "Bearer cal_live_fixture123");
      assert.equal(headers.get("cal-api-version"), "2026-05-01");
      if (state.calStatus !== 200) return Response.json({}, { status: state.calStatus });
      if (url.pathname === "/v2/me") return Response.json({ data: { id: 7, username: "ash" } });
      const second = url.searchParams.get("cursor") === "next";
      return Response.json({
        data: second ? bookings : [], pagination: { hasMore: !second, nextCursor: second ? null : "next" },
      });
    }
    const name = key(url.pathname);
    const method = (init.method || "GET").toUpperCase();
    if (method === "GET" && !name) {
      const prefix = url.searchParams.get("prefix");
      return Response.json({ blobs: [...state.blobs.keys()].filter(k => k.startsWith(prefix)).map(k => ({ key: k, etag: "x" })), directories: [] });
    }
    if (method === "DELETE") { state.blobs.delete(name); return new Response(null, { status: 204 }); }
    if (method === "PUT") {
      if (name.startsWith("shared/")) {
        assert.equal(headers.get("if-match"), `v${state.version}`, "workspace writes must be conditional");
        if (state.conflicts-- > 0) { state.version++; return new Response(null, { status: 412 }); }
        state.version++;
      }
      state.blobs.set(name, init.body);
      return new Response(null, { headers: { etag: `v${state.version}` } });
    }
    return state.blobs.has(name) ? new Response(state.blobs.get(name), { headers: { etag: `v${state.version}` } }) : new Response(null, { status: 404 });
  });
  const token = createSession();
  state.send = async (method, body, auth = token) => {
    const response = await coachCal(new Request("https://site.test/api/coach-cal", {
      method, headers: auth ? { Authorization: `Bearer ${auth}` } : {}, body: body && JSON.stringify(body),
    }));
    return { status: response.status, body: await response.json() };
  };
  state.workspace = () => JSON.parse(state.blobs.get("shared/team-workspace-v2"));
  return state;
}

test("connecting a coach checks the key, syncs every page and never returns the key", async t => {
  const state = fixture(t, { conflicts: 1 });
  const { status, body } = await state.send("PUT", { coachId: "hq-ash", apiKey: "cal_live_fixture123" });
  assert.equal(status, 200);
  assert.equal(body.changed, 1);
  assert.equal(body.connections["hq-ash"].account, "ash");
  assert.ok(body.connections["hq-ash"].syncedAt);
  assert.doesNotMatch(JSON.stringify(body), /cal_live/);
  assert.equal(state.workspace().scheduled.length, 1);
  assert.equal(state.workspace().cloud.revision, 5);
  assert.doesNotMatch(state.blobs.get("shared/team-workspace-v2"), /cal_live/);

  const version = state.version;
  assert.equal(await syncBookings(), 0);
  assert.equal(state.version, version, "an unchanged schedule is not rewritten");

  state.calStatus = 401;
  await syncBookings();
  const after = (await state.send("GET")).body.connections["hq-ash"];
  assert.match(after.error, /rejected/);
  assert.ok(after.syncedAt, "the last good sync time is kept");

  assert.deepEqual((await state.send("DELETE", { coachId: "hq-ash" })).body.connections, {});
  assert.equal([...state.blobs.keys()].filter(name => !name.startsWith("shared/")).length, 0);
});

test("a rejected, malformed or unauthorised key is never saved", async t => {
  const state = fixture(t, { calStatus: 401 });
  assert.equal((await state.send("PUT", { coachId: "hq-ash", apiKey: "cal_live_fixture123" }, "bad")).status, 401);
  assert.equal((await state.send("GET", null, "")).status, 401);
  assert.equal((await state.send("PUT", { coachId: "hq-ash", apiKey: "password" })).status, 400);
  assert.equal((await state.send("PUT", { coachId: "../x", apiKey: "cal_live_fixture123" })).status, 400);
  assert.equal(state.calls.length, 0);
  const rejected = await state.send("PUT", { coachId: "hq-ash", apiKey: "cal_live_fixture123" });
  assert.equal(rejected.status, 502);
  assert.match(rejected.body.error, /rejected/);
  assert.equal(state.blobs.size, 1);
});

test("removing a synced session in HQ hides it instead of letting the next sync restore it", async () => {
  const source = await readFile(new URL("../apps/hq/js/business.js", import.meta.url), "utf8");
  const context = vm.createContext({
    DB: { scheduled: [{ id: "cal-book1", calUid: "book1", done: false }, { id: "manual", done: false }] },
    UI: { renderers: {}, refresh() {}, confirm: (_, accept) => accept() }, saveDB() {},
  });
  vm.runInContext(`${source}\nBusiness.scheduleRemove('cal-book1'); Business.scheduleRemove('manual');`, context);
  assert.equal(context.DB.scheduled.length, 1);
  assert.equal(context.DB.scheduled[0].hidden, true);
  const data = workspace({ scheduled: context.DB.scheduled });
  assert.equal(ingest(data, [booking()]), 0);
});
