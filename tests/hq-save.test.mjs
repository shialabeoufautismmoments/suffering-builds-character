import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { setEnvironmentContext } from "@netlify/blobs";
import coachWorkspace from "../netlify/functions/coach-workspace.mjs";
import { createSession } from "../netlify/lib/coach-auth.mjs";

const client = (id, name, minute) => ({ id, name, updatedAt: `2026-12-19T12:${minute}:00.000Z` });
const copy = value => JSON.parse(JSON.stringify(value));

// Runs the real HQ save code against a shared copy that checks revisions like the server.
async function hq(clients, { beforePut, beforeGet } = {}) {
  const server = { clients: copy(clients), coaches: [], cloud: { revision: 1 } };
  const read = name => readFile(new URL(`../apps/hq/js/${name}.js`, import.meta.url), "utf8");
  let puts = 0;
  const context = vm.createContext({
    console, setInterval() {}, clearInterval() {}, clearTimeout() {}, setTimeout: () => 0,
    document: { getElementById: () => null }, UI: { toast() {} }, Access: { unlocked: true, updateNav() {} },
    window: { api: {
      saveStore: async () => true,
      coachWorkspaceGet: async () => { const data = copy(server); beforeGet?.(context); return { data }; },
      coachWorkspacePut: async payload => {
        const sent = copy(payload);
        beforePut?.(context, server, ++puts);
        if (sent.baseRevision !== server.cloud.revision) return { conflict: true, data: copy(server), error: "Changed" };
        Object.assign(server, sent.data, { cloud: { revision: server.cloud.revision + 1 } });
        return { data: copy(server) };
      },
    } },
  });
  vm.runInContext(`${await read("store")}\n${await read("sync")}\nObject.assign(globalThis, { DB, Sync, saveDB });`, context);
  Object.assign(context.DB, copy(server));
  return { context, server, names: () => Array.from(context.DB.clients, item => item.name).sort() };
}

test("an edit made while HQ is uploading is kept and sent next", async () => {
  const { context, server, names } = await hq([client("a", "Ana", "00")], {
    beforePut: (app, _server, count) => {
      if (count === 1) { app.DB.clients.push(client("b", "Typed during upload", "05")); app.saveDB(); }
    },
  });
  context.saveDB();
  assert.equal(await context.Sync.push({ quiet: true }), true);
  assert.deepEqual(names(), ["Ana", "Typed during upload"]);
  assert.equal(context.Sync.dirty, true);
  await context.Sync.push({ quiet: true });
  assert.equal(server.clients.length, 2);
  assert.equal(context.Sync.dirty, false);
});

test("an edit made while HQ is downloading is merged with the newer team copy", async () => {
  const { context, server, names } = await hq([client("a", "Ana", "00")], {
    beforeGet: app => { app.DB.clients.push(client("b", "Typed during download", "05")); app.saveDB(); },
  });
  server.clients.push(client("c", "From a teammate", "04"));
  server.cloud.revision = 2;
  await context.Sync.pull({ quiet: true });
  assert.deepEqual(names(), ["Ana", "From a teammate", "Typed during download"]);
  assert.equal(context.Sync.dirty, true);
});

test("repeated conflicts merge everyone's changes instead of dropping one side", async () => {
  const { context, server, names } = await hq([client("a", "Ana", "00")], {
    beforePut: (_app, shared, count) => {
      if (count < 4) { shared.clients.push(client("t" + count, "Teammate " + count, "0" + count)); shared.cloud.revision++; }
    },
  });
  context.DB.clients.push(client("mine", "Mine", "09"));
  context.saveDB();
  assert.equal(await context.Sync.push({ quiet: true }), true);
  assert.deepEqual(names(), ["Ana", "Mine", "Teammate 1", "Teammate 2", "Teammate 3"]);
  assert.equal(server.clients.length, 5);
});

test("a save that keeps failing stays pending with the local copy untouched", async () => {
  const { context, names } = await hq([client("a", "Ana", "00")], { beforePut: (_app, shared) => { shared.cloud.revision++; } });
  context.DB.clients.push(client("mine", "Mine", "09"));
  context.saveDB();
  assert.equal(await context.Sync.push({ quiet: true }), false);
  assert.deepEqual(names(), ["Ana", "Mine"]);
  assert.equal(context.Sync.dirty, true);
});

test("the server refuses a save when the workspace changed a moment earlier", async t => {
  const edgeURL = "https://blobs.test";
  setEnvironmentContext({ edgeURL, uncachedEdgeURL: edgeURL, siteID: "fixture", token: "test" });
  process.env.COACH_SESSION_SECRET = "test-secret";
  let stored = JSON.stringify({ clients: [], cloud: { revision: 3 } });
  let etag = '"v1"';
  t.mock.method(globalThis, "fetch", async (_input, init = {}) => {
    if ((init.method || "get").toLowerCase() === "get") return new Response(stored, { headers: { etag } });
    // A teammate's save lands between this request's read and its write.
    stored = JSON.stringify({ clients: [client("c", "Teammate", "01")], cloud: { revision: 4 } });
    etag = '"v2"';
    const condition = new Headers(init.headers).get("if-match");
    if (condition && condition !== etag) return new Response(null, { status: 412 });
    stored = init.body;
    return new Response(null, { headers: { etag: '"v3"' } });
  });
  const response = await coachWorkspace(new Request("https://site.test/api/coach-workspace", {
    method: "PUT", headers: { Authorization: `Bearer ${createSession()}` },
    body: JSON.stringify({ data: { clients: [] }, baseRevision: 3 }),
  }));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).data.clients[0].name, "Teammate");
});
