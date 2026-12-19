import assert from "node:assert/strict";
import test from "node:test";
import { setEnvironmentContext } from "@netlify/blobs";
import { ingestBookings } from "../netlify/lib/cal-bookings.mjs";
import scheduledReminders, { dueReminders, reminderContent } from "../netlify/functions/discord-session-reminders.mjs";

const coachId = "154000000000000003";
const start = new Date("2026-09-14T18:00:00Z");
const before = minutes => new Date(start - minutes * 60_000);

function appointments() {
  return {
    clients: [{ id: "player", name: "Player One", coachId: "assigned" }],
    coaches: [{ id: "assigned", discordId: coachId }],
    scheduled: [{ id: "lesson", clientId: "player", date: "2026-09-14", time: "13:00" }],
    settings: { timeZone: "America/Winnipeg" },
  };
}

test("coach DMs have their own offsets and log even if a client has no Discord or pauses reminders", () => {
  const data = appointments();
  const [early] = dueReminders(data, {}, before(1440));
  assert.equal(early.coachUserId, coachId);
  assert.equal(early.instant.toISOString(), start.toISOString());
  const sent = { [early.key]: "sent", "lesson:60": "sent" };
  assert.equal(dueReminders(data, sent, before(1435)).length, 0);
  data.clients[0].discordId = "154000000000000002";
  data.clients[0].discordReminderSettings = { paused: true, offsetsMinutes: [15] };
  const [later] = dueReminders(data, sent, before(60));
  assert.equal(later.coachUserId, coachId);
  assert.notEqual(later.key, early.key);
  assert.equal(dueReminders(data, sent, before(15)).length, 0);
  sent[later.key] = "sent";
  assert.equal(dueReminders(data, sent, before(55)).length, 0);
  data.scheduled[0].time = "14:00";
  assert.equal(dueReminders(data, sent, start)[0].coachUserId, coachId);
});

test("only the chosen coach is eligible, including when switching or clearing IDs", () => {
  const data = appointments();
  const substitute = { id: "sub", discord: "coach.name" };
  data.coaches.push(substitute);
  data.scheduled[0].coachId = substitute.id;
  const due = (sent = {}) => dueReminders(data, sent, before(60));
  assert.equal(due().length, 0);
  substitute.discord = `<@!${coachId}>`;
  const [legacy] = due();
  assert.equal(legacy.coachUserId, coachId);
  for (const invalid of ["", "1234", `<@${coachId}`, Number(coachId)]) {
    substitute.discordId = invalid;
    assert.equal(due().length, 0);
  }
  substitute.discordId = "154000000000000009";
  assert.equal(due({ [legacy.key]: "sent" })[0].coachUserId, substitute.discordId);
  data.coaches.pop();
  assert.equal(due()[0].coachUserId, coachId);
});

test("a confirmed Cal.com booking sends a reminder to its host before the guest has a client profile", () => {
  const data = appointments();
  data.scheduled = [];
  const booking = {
    uid: "lesson1", status: "accepted", start: start.toISOString(), hosts: [{ id: 42 }],
    attendees: [{ name: "Guest Coachable" }], metadata: { leadId: "private-reference" },
  };
  const sync = status => ingestBookings(data, {
    coachId: "assigned", accountId: 42, bookings: [{ ...booking, status }],
  }, { timeZone: "America/Winnipeg", now: before(240) });
  assert.equal(sync("accepted"), 1);
  assert.equal(sync("accepted"), 0);
  const reminders = dueReminders(data, {}, before(60));
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].coachUserId, coachId);
  assert.match(reminderContent(reminders[0]), /Guest Coachable/);
  assert.doesNotMatch(reminderContent(reminders[0]), /private-reference/);
  assert.equal(sync("cancelled"), 1);
  assert.equal(dueReminders(data, {}, before(60)).length, 0);
});

test("a last-minute guest booking gets one DM before the start, including after a reschedule", () => {
  const data = appointments();
  data.scheduled = [{
    id: "booking", coachId: "assigned", clientId: "", guestName: "Guest", startAt: start.toISOString(),
    createdAt: before(25).toISOString(), source: "cal",
  }];
  const due = dueReminders(data, {}, before(21), { offsets: [60, 60, 1440] });
  assert.equal(due.length, 1);
  assert.equal(due[0].coachUserId, coachId);
  assert.match(reminderContent(due[0]), /Guest/);
  const sent = { [due[0].key]: "sent" };
  assert.equal(dueReminders(data, sent, before(20)).length, 0);
  data.scheduled[0].updatedAt = before(10).toISOString();
  data.scheduled[0].startAt = before(-5).toISOString();
  assert.equal(dueReminders(data, sent, before(8)).length, 1);
});

test("skip inactive, invalid and out-of-window sessions for coaches", () => {
  const data = appointments();
  for (const minutes of [61, 49, 0, -1]) assert.equal(dueReminders(data, {}, before(minutes)).length, 0);
  for (const changes of [{ done: true }, { cancelled: true }, { hidden: true }, { time: "" }, { timeZone: "bad" }]) {
    const scheduled = [{ ...data.scheduled[0], ...changes }];
    assert.equal(dueReminders({ ...data, scheduled }, {}, before(60)).length, 0);
  }
  assert.equal(dueReminders(data, {}, start, { offsets: [5] }).length, 0);
  data.clients[0].archivedAt = "2026-09-01";
  assert.equal(dueReminders(data, {}, before(60)).length, 0);
});

test("a failed coach DM retries privately without repeating the client's reminder", async t => {
  const previous = { env: process.env, netlify: globalThis.Netlify, context: globalThis.netlifyBlobsContext };
  t.after(() => {
    process.env = previous.env;
    globalThis.Netlify = previous.netlify;
    globalThis.netlifyBlobsContext = previous.context;
  });
  globalThis.Netlify = undefined;
  globalThis.netlifyBlobsContext = undefined;
  process.env = {
    DISCORD_BOT_TOKEN: "fixture-bot",
    DISCORD_REMINDER_ADMIN_SECRET: "fixture-secret",
    DISCORD_REMINDER_OFFSETS_MINUTES: "60",
    DISCORD_REMINDER_CHANNEL_ID: "154000000000000001",
  };
  const edgeURL = "https://blobs.test";
  setEnvironmentContext({ edgeURL, uncachedEdgeURL: edgeURL, siteID: "fixture", token: "test" });
  // A five-minute scheduler may run several minutes after the target offset.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-09-14T17:04:00Z") });
  const client = {
    id: "player", name: "Player One", clientCode: "PRIVATE-CODE", discordId: "154000000000000002", coachId: "regular",
  };
  const coach = { id: "guest", discordId: "154000000000000003" };
  const workspace = {
    clients: [client],
    coaches: [{ id: "regular", discordId: "154000000000000004" }, coach],
    scheduled: [{
      id: "meeting", clientId: client.id, coachId: coach.id, date: "2026-09-14", time: "18:00", timeZone: "UTC",
      discordChannelId: "154000000000000005", notes: "PRIVATE-NOTES",
    }],
  };

  const discord = "https://discord.com/api/v10";
  const openDM = `${discord}/users/@me/channels`;
  const dmId = "154000000000000006";
  const coachMessage = `${discord}/channels/${dmId}/messages`;
  const clientMessage = `${discord}/channels/${workspace.scheduled[0].discordChannelId}/messages`;
  const posts = [];
  const blobs = new Map();
  let dmStatus = 403;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { origin, pathname } = new URL(url);
    if (origin === edgeURL) {
      if (options.method.toUpperCase() === "PUT") blobs.set(pathname, options.body);
      if (pathname.endsWith("/shared/team-workspace-v2")) return Response.json(workspace);
      return new Response(blobs.get(pathname), { status: blobs.has(pathname) ? 200 : 404, headers: { etag: "v1" } });
    }
    const auth = new Headers(options.headers).get("authorization");
    posts.push({ url: String(url), method: options.method, auth, body: JSON.parse(options.body) });
    if (url === openDM) return Response.json({ id: dmId });
    if (url === coachMessage) return Response.json({}, { status: dmStatus });
    if (url === clientMessage) return Response.json({});
    assert.fail(`Unexpected request to ${url}`);
  });
  const endpoint = "https://example.test/.netlify/functions/discord-session-reminders?secret=fixture-secret";
  const run = async (query = "") => {
    const response = await scheduledReminders(new Request(endpoint + query, { method: "POST" }));
    return response.json();
  };

  const preview = await run("&dryRun=1");
  assert.equal(preview.due, 2);
  assert.equal(preview.sent, 0);
  assert.equal(posts.length, 0);
  assert.equal(blobs.size, 0);

  const first = await run();
  assert.equal(first.sent, 1);
  assert.equal(first.errors.length, 1);
  assert.deepEqual(posts.map(post => post.url).sort(), [openDM, coachMessage, clientMessage].sort());
  const channel = posts.find(post => post.url === clientMessage).body;
  assert.deepEqual(channel.allowed_mentions, { parse: [], users: [client.discordId] });
  assert.ok(channel.content.includes(`<@${client.discordId}>`));
  assert.ok(!channel.content.includes(coach.discordId));

  dmStatus = 200;
  t.mock.timers.tick(5 * 60_000);
  assert.equal((await run()).sent, 1);
  assert.equal((await run()).due, 0);
  assert.deepEqual(posts.slice(3).map(post => post.url), [openDM, coachMessage]);
  const [attempt, retry] = posts.filter(post => post.url === coachMessage);
  assert.ok(attempt.body.nonce);
  assert.equal(retry.body.nonce, attempt.body.nonce);
  for (const { url, method, auth, body } of posts) {
    assert.equal(method, "POST");
    assert.equal(auth, "Bot fixture-bot");
    if (url === openDM) assert.equal(body.recipient_id, coach.discordId);
    if (url === coachMessage) {
      assert.equal(body.enforce_nonce, true);
      assert.deepEqual(body.allowed_mentions, { parse: [] });
      assert.match(body.content, /Player One/);
      const timestamp = Date.parse("2026-09-14T18:00:00Z") / 1000;
      assert.ok(body.content.includes(`<t:${timestamp}:F>`));
      assert.ok(body.content.includes(`<t:${timestamp}:R>`));
      assert.doesNotMatch(JSON.stringify(body), /PRIVATE-CODE|PRIVATE-NOTES/);
    }
  }
});
