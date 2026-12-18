import test from "node:test";
import assert from "node:assert/strict";
import { setEnvironmentContext } from "@netlify/blobs";
import openings, { availabilityCoaches } from "../netlify/functions/coaching-openings.mjs";
import { createSession } from "../netlify/lib/coach-auth.mjs";

const request = (body, token) => new Request("https://example.org/api/coaching-openings", {
  method: body ? "PUT" : "GET",
  headers: token ? { Authorization: "Bearer " + token } : {},
  body: body ? JSON.stringify(body) : undefined
});

test("availability includes opted-in members and enabled bookings once, without listing every staff member", () => {
  const roster = [
    { id: "effort", name: "Eff0rt", role: "Coach", includeInAvailability: true },
    { id: "staff", name: "Staff", isStaff: true },
    { id: "bookable", name: "Coach" },
    { id: "disabled", name: "Former coach" },
  ];
  const listings = [{ playerId: "bookable" }, { playerId: "disabled", enabled: false }];
  const expected = [{ id: "effort", name: "Eff0rt" }, { id: "bookable", name: "Coach" }];
  assert.deepEqual(availabilityCoaches(roster, listings), expected);
  assert.deepEqual(availabilityCoaches(roster, [...listings, { playerId: "effort" }]), expected);
});

test("only HQ can publish availability and public reads expose only public profile fields", async t => {
  const edgeURL = "https://blobs.test";
  setEnvironmentContext({ edgeURL, uncachedEdgeURL: edgeURL, siteID: "fixture", token: "test" });
  process.env.COACH_SESSION_SECRET = "test-secret";
  const token = createSession();
  let data;
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls++;
    assert.match(String(url), /hone-public-coaching\/openings-v1/);
    if (opts.method.toUpperCase() === "PUT") {
      const headers = new Headers(opts.headers);
      if (data && headers.get("if-match") !== "v1") return new Response(null, { status: 412 });
      if (!data) assert.equal(headers.get("if-none-match"), "*");
      data = opts.body;
      return new Response(null, { headers: { etag: "v1" } });
    }
    return data ? new Response(data, { headers: { etag: "v1" } }) : new Response(null, { status: 404 });
  });
  const blank = { entries: [], version: null };
  assert.equal((await openings(request(blank))).status, 401);
  assert.equal((await openings(request(blank, "invalid"))).status, 401);
  assert.equal(calls, 0);
  const first = await (await openings(request())).json();
  assert.deepEqual(first.entries, []);
  assert.equal(first.version, null);
  assert.equal(first.games.length, 4);
  for (const coach of first.coaches) assert.deepEqual(Object.keys(coach).sort(), ["id", "name"]);
  const entry = { game: "Deadlock", coach: first.coaches[0].id, status: "open" };
  for (const entries of [[{ ...entry, coach: "private-account" }], [{ ...entry, game: "bad" }],
    [{ ...entry, status: "other" }], [entry, entry]]) {
    assert.equal((await openings(request({ ...blank, entries }, token))).status, 400);
  }
  const publish = (entries, version = null) => openings(request({ entries, version }, token));
  assert.equal((await publish([{ ...entry, notes: "not public" }])).status, 200);
  const snapshot = await openings(request());
  assert.equal(snapshot.headers.get("Cache-Control"), "no-store");
  const live = await snapshot.json();
  assert.deepEqual(live.entries, [entry]);
  assert.equal((await publish([])).status, 409);
  assert.equal((await publish([{ ...entry, status: "waitlist" }], live.version)).status, 200);
  assert.equal((await (await openings(request())).json()).entries[0].status, "waitlist");
  assert.equal((await publish([], live.version)).status, 200);
  assert.deepEqual((await (await openings(request())).json()).entries, []);
});
