import assert from "node:assert/strict";
import test from "node:test";
import { setEnvironmentContext } from "@netlify/blobs";
import clientWorkspace from "../netlify/functions/client-workspace.mjs";
import scheduledReminders from "../netlify/functions/discord-session-reminders.mjs";

const guild = "154000000000000001", channel = "154000000000000002", hook = "154000000000000003", intake = "154000000000000004";
const workspacePath = "/fixture/site:coachsbc-workspace/shared/team-workspace-v2";

function setup(t, settings = {}) {
  const previous = { netlify: globalThis.Netlify, env: process.env, context: globalThis.netlifyBlobsContext };
  t.after(() => {
    globalThis.Netlify = previous.netlify;
    process.env = previous.env;
    globalThis.netlifyBlobsContext = previous.context;
  });
  process.env = {};
  globalThis.Netlify = { env: new Map(Object.entries({
    DISCORD_GUILD_ID: guild, DISCORD_BOT_TOKEN: "test-bot", DISCORD_INTAKE_CHANNEL_ID: intake,
    STRIPE_SECRET_KEY: "rk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", ...settings,
  })) };
  const edgeURL = "https://blobs.test";
  setEnvironmentContext({ edgeURL, uncachedEdgeURL: edgeURL, siteID: "fixture", token: "test" });

  const world = { blobs: new Map(), posts: [], errors: [], reply: 200, isPrivate: true, hookStatus: 200, channelsStatus: 200, now: Date.now() };
  let version = 0;
  const save = (path, body) => world.blobs.set(path, { body, etag: `"v${++version}"` });
  world.read = () => JSON.parse(world.blobs.get(workspacePath).body);
  world.write = workspace => save(workspacePath, JSON.stringify(workspace));
  world.write({ coaches: [], clients: [{ id: "player", name: "Player <One>", clientCode: "TEST-CODE", game: "Overwatch 2" }] });
  t.mock.method(console, "error", message => world.errors.push(message));
  t.mock.method(Date, "now", () => world.now);
  t.mock.method(globalThis, "fetch", async (input, options = {}) => {
    const url = new URL(input);
    if (url.origin === edgeURL) {
      const saved = world.blobs.get(url.pathname);
      if (options.method?.toUpperCase() !== "PUT") {
        return saved ? new Response(saved.body, { headers: { etag: saved.etag } }) : new Response(null, { status: 404 });
      }
      const headers = new Headers(options.headers);
      if ((headers.get("if-none-match") === "*" && saved) || (headers.has("if-match") && headers.get("if-match") !== saved?.etag)) {
        return new Response(null, { status: 412 });
      }
      save(url.pathname, options.body);
      return new Response(null, { headers: { etag: world.blobs.get(url.pathname).etag } });
    }
    assert.equal(url.hostname, "discord.com", `Unexpected request to ${url}`);
    if (url.pathname.endsWith(`/guilds/${guild}/channels`)) return Response.json([
      { id: channel, name: "coaches", type: 0, permission_overwrites: [{ id: guild, type: 0, deny: world.isPrivate ? "1024" : "0" }] },
    ], { status: world.channelsStatus });
    if (url.pathname.endsWith(`/channels/${channel}/webhooks`)) return Response.json([
      { type: 1, name: "HONE Session Requests", channel_id: channel, id: hook, token: "fixture-secret" },
    ], { status: world.hookStatus });
    const via = url.pathname.includes("/webhooks/") ? "coaches" : url.pathname.includes(intake) ? "intake" : "";
    assert.ok(via, `Unexpected request to ${url}`);
    const body = JSON.parse(options.body);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.doesNotMatch(options.body, /TEST-CODE|<One>/);
    assert.ok(world.read().clients[0].sessionRequests.length, "saved before anyone is told");
    world.posts.push({ via, ...body.embeds[0] });
    return Response.json({}, { status: world.reply });
  });
  return world;
}

const submit = (id, details = {}) => clientWorkspace(new Request("https://site.test/api/client-workspace", {
  method: "PUT",
  body: JSON.stringify({ code: "TEST-CODE", changes: { sessionRequests: [{ id, preferredTimes: "Tuesday after 6", message: id, ...details }] } }),
}));
const retry = world => {
  world.now += 5 * 60_000;
  return scheduledReminders(new Request("https://site.test/.netlify/functions/discord-session-reminders", { method: "POST" }));
};

test("a request without payment alerts #coaches once", async t => {
  const world = setup(t);
  assert.equal((await submit("first", { sessionCount: 4 })).status, 200);
  assert.equal(world.posts.length, 1);
  const [post] = world.posts;
  assert.deepEqual([post.via, post.title, post.description], ["coaches", "New session request · Player One", "first"]);
  assert.deepEqual(post.fields.map(field => field.value), ["Tuesday after 6", "4"]);
  // The client app can resend the same request after a dropped connection.
  await submit("first", { sessionCount: 4 });
  await retry(world);
  await retry(world);
  assert.equal(world.posts.length, 1);
});

test("a failed alert keeps the request and is retried until it arrives or is handled", async t => {
  const world = setup(t);
  world.reply = 503;
  assert.equal((await submit("second")).status, 200);
  await retry(world);
  assert.equal(world.posts.length, 2);
  world.reply = 200;
  await retry(world);
  await retry(world);
  assert.equal(world.posts.length, 3);

  world.channelsStatus = 500;
  await submit("third");
  assert.equal(world.posts.length, 3, "a Discord outage waits instead of using the other channel");
  const workspace = world.read();
  workspace.clients[0].sessionRequests.at(-1).status = "scheduled";
  world.write(workspace);
  world.channelsStatus = 200;
  await retry(world);
  assert.equal(world.posts.length, 3);
  assert.ok(world.errors.every(message => !message.includes("fixture-secret")));
});

test("without a private #coaches webhook the alert goes to the bookings channel", async t => {
  const world = setup(t);
  world.isPrivate = false;
  await submit("public");
  world.isPrivate = true;
  world.hookStatus = 403;
  await submit("no-permission");
  globalThis.Netlify.env.set("DISCORD_SESSION_REQUEST_WEBHOOK_URL", "https://example.com/not-discord");
  await submit("bad-setting");
  globalThis.Netlify.env.set("DISCORD_SESSION_REQUEST_WEBHOOK_URL", `https://discord.com/api/webhooks/${hook}/custom`);
  await submit("override");
  await retry(world);
  assert.deepEqual(world.posts.map(post => [post.description, post.via]),
    [["public", "intake"], ["no-permission", "intake"], ["bad-setting", "intake"], ["override", "coaches"]]);
});

test("purchases, older requests and forged flags never trigger this alert", async t => {
  const world = setup(t);
  const workspace = world.read();
  workspace.clients[0].sessionRequests = [{ id: "legacy", status: "open", message: "Old", createdAt: new Date().toISOString() }];
  world.write(workspace);
  const purchase = await submit("buy", { packageId: "duo:psev+ash", unitAmount: 2500, sessionCount: 2, consent: true, notifyCoaches: true });
  assert.equal(purchase.status, 200);
  assert.doesNotMatch(await purchase.text(), /notifyCoaches/);
  assert.deepEqual(world.read().clients[0].sessionRequests.map(request => request.notifyCoaches), [undefined, false]);
  await retry(world);
  assert.equal(world.posts.length, 0);

  await submit("stale");
  world.posts.length = 0;
  world.blobs.forEach((value, path) => { if (path.includes("session-request")) world.blobs.delete(path); });
  world.now += 8 * 24 * 60 * 60 * 1000;
  await retry(world);
  assert.equal(world.posts.length, 0, "retries stop after a week");
});
