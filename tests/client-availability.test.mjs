import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { getStore, setEnvironmentContext } from "@netlify/blobs";
import { BlobsServer } from "@netlify/blobs/server";
import clientAvailability from "../netlify/functions/client-availability.mjs";
import discordInteractions from "../netlify/functions/discord-interactions.mjs";
import { availabilityMessage, normalizeAvailabilityDay, saveAvailability } from "../netlify/lib/client-availability.mjs";
import { addDays, autocompleteChoices } from "../netlify/lib/discord-bot.mjs";

test("availability uses the entered time zone, supports overnight windows, and validates boundaries", () => {
  const now = Date.parse("2026-03-01T13:00:00Z");
  const timeZone = "America/Winnipeg";
  const date = "2026-03-07";
  const { day } = normalizeAvailabilityDay({ date, timeZone, windows: [{ start: "23:00", end: "04:00" }] }, now);
  assert.equal(new Date(day.windows[0].startAt).toISOString(), "2026-03-08T05:00:00.000Z");
  assert.equal(new Date(day.windows[0].endAt).toISOString(), "2026-03-08T09:00:00.000Z");
  assert.match(normalizeAvailabilityDay({ date: "2026-03-08", timeZone, windows: [{ start: "02:30", end: "04:00" }] }, now).error, /does not exist/);
  assert.match(normalizeAvailabilityDay({ date, timeZone, windows: [{ start: "10:00", end: "12:00" }, { start: "11:00", end: "13:00" }] }, now).error, /overlap/);
  assert.match(normalizeAvailabilityDay({ date, timeZone: "Bad/Timezone", windows: [{ start: "10:00", end: "12:00" }] }, now).error, /time zone/);
  assert.match(normalizeAvailabilityDay({ date: "2026-03-01", timeZone, windows: [{ start: "02:00", end: "04:00" }] }, now).error, /future/);
  assert.match(normalizeAvailabilityDay({ date: `${date}Z`, timeZone, windows: [] }, now).error, /valid calendar date/);
});

test("availability writes retry conditional conflicts while preserving another day's changes", async () => {
  const now = Date.parse("2026-03-01T13:00:00Z");
  const day = date => normalizeAvailabilityDay({ date, timeZone: "UTC", windows: [{ start: "10:00", end: "12:00" }] }, now).day;
  const changes = day("2026-03-02");
  const concurrent = day("2026-03-03");
  let record = null;
  let attempts = 0;
  const store = {
    getWithMetadata: async () => record,
    setJSON: async (_key, data, condition) => {
      if (++attempts === 1) {
        assert.deepEqual(condition, { onlyIfNew: true });
        record = { data: [concurrent], etag: "concurrent" };
        return { modified: false };
      }
      assert.deepEqual(condition, { onlyIfMatch: "concurrent" });
      assert.deepEqual(data, [changes, concurrent]);
      return { modified: true };
    },
  };
  assert.deepEqual(await saveAvailability("one", changes, now, store), [changes, concurrent]);
});

test("the client API isolates availability and the signed staff command posts localized timestamps", async t => {
  const root = path.resolve(tmpdir());
  const directory = await mkdtemp(path.join(root, "sbc-availability-"));
  const blobs = new BlobsServer({ directory, token: "fixture-token" });
  const { port } = await blobs.start();
  const apiURL = `http://localhost:${port}`;
  const originalContext = globalThis.netlifyBlobsContext;
  t.after(async () => {
    globalThis.netlifyBlobsContext = originalContext;
    await blobs.stop();
    assert.equal(path.dirname(directory), root);
    assert.match(path.basename(directory), /^sbc-availability-/);
    await rm(directory, { recursive: true, force: true });
  });
  setEnvironmentContext({ apiURL, siteID: "fixture-site", token: "fixture-token" });
  const workspace = { clients: [
    { id: "one", name: "Player One", clientCode: "SBC-ONE" },
    { id: "two", name: "Player Two", clientCode: "SBC-TWO" },
    { id: "old", name: "Player Old", clientCode: "SBC-OLD", archivedAt: "2026-01-02" },
  ] };
  const workspaceStore = getStore("coachsbc-workspace");
  await workspaceStore.setJSON("shared/team-workspace-v2", workspace);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const guild = "154000000000000001";
  const caller = "154000000000000002";
  const origin = "154000000000000003";
  const destination = "154000000000000004";
  t.mock.method(Date, "now", () => Date.parse("2026-12-09T19:00:00Z"));
  const date = addDays(new Date(Date.now()).toISOString().slice(0, 10), 1);
  const startAt = Date.parse(`${date}T18:00:00Z`);
  const endAt = Date.parse(`${date}T21:00:00Z`);
  const day = { clientId: "two", date, timeZone: "UTC", windows: [{ start: "18:00", end: "21:00" }] };

  const api = (code, data) => clientAvailability(new Request("https://example.test/api/client-availability", {
    method: data ? "PUT" : "GET",
    headers: { "x-client-code": code, "content-type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  }));
  assert.equal((await api("SBC-OLD")).status, 401);
  assert.equal((await api("wrong", day)).status, 401);
  assert.equal((await api("SBC-ONE", { ...day, timeZone: "Wrong/Zone" })).status, 400);
  assert.equal((await api("SBC-ONE", day)).status, 200);
  assert.deepEqual(await (await api("SBC-TWO")).json(), { days: [] });
  assert.deepEqual(await workspaceStore.get("shared/team-workspace-v2", { type: "json" }), workspace);

  t.mock.method(globalThis, "fetch", (() => {
    const realFetch = globalThis.fetch;
    return (url, options) => {
      if (String(url) !== `https://discord.com/api/v10/channels/${destination}/messages`) return realFetch(url, options);
      const payload = JSON.parse(options.body);
      assert.equal(options.method, "POST");
      assert.deepEqual(payload.allowed_mentions, { parse: [] });
      assert.match(payload.content, new RegExp(`<t:${startAt / 1000}:f> – <t:${endAt / 1000}:f>`));
      return Promise.resolve(new Response(null, { status: 200 }));
    };
  })());
  const savedEnv = { publicKey: process.env.DISCORD_PUBLIC_KEY, guild: process.env.DISCORD_GUILD_ID, token: process.env.DISCORD_BOT_TOKEN };
  process.env.DISCORD_PUBLIC_KEY = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  process.env.DISCORD_GUILD_ID = guild;
  process.env.DISCORD_BOT_TOKEN = "test-discord-token";
  t.after(() => {
    for (const [key, value] of [["DISCORD_PUBLIC_KEY", savedEnv.publicKey], ["DISCORD_GUILD_ID", savedEnv.guild], ["DISCORD_BOT_TOKEN", savedEnv.token]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  async function command(permissions, channel, resolved = true) {
    const options = [{ name: "client", value: "one" }];
    if (channel) options.push({ name: "channel", value: channel });
    const body = JSON.stringify({
      type: 2, guild_id: guild, channel_id: origin,
      member: { permissions, roles: [], user: { id: caller } },
      data: { name: "availability", options, ...(channel && resolved ? { resolved: { channels: { [channel]: { id: channel } } } } : {}) },
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = sign(null, Buffer.from(timestamp + body), privateKey).toString("hex");
    return (await discordInteractions(new Request("https://example.test/api/discord", {
      method: "POST",
      headers: { "x-signature-ed25519": signature, "x-signature-timestamp": timestamp },
      body,
    }))).json();
  }

  assert.match((await command("0")).data.content, /limited to configured coaching staff/);
  assert.match((await command("32", destination, false)).data.content, /destination channel in this server/);
  assert.deepEqual(autocompleteChoices(workspace, { data: { name: "availability", options: [{ name: "client", value: "player", focused: true }] } }), [
    { name: "Player One", value: "one" }, { name: "Player Two", value: "two" },
  ]);
  assert.match((await command("32")).data.content, new RegExp(`<t:${startAt / 1000}:f>`));
  const posted = await command("32", destination);
  assert.equal(posted.data.flags, 64);
  assert.match(posted.data.content, /Posted availability/);
  assert.equal((await api("SBC-ONE", { date, windows: [] })).status, 200);
  assert.match((await command("32")).data.content, /no available times/);
  assert.equal(availabilityMessage("Player One", [], { now: Date.now() }), null);
});
