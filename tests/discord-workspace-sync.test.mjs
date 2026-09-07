import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function syncMerge() {
  const source = await readFile(path.join(root, "apps/hq/js/sync.js"), "utf8");
  const context = vm.createContext({ console, DB: {}, UI: {}, window: { api: {} }, Access: {} });
  vm.runInContext(`${source}\nglobalThis.mergeWorkspace = Sync.merge;`, context);
  return context.mergeWorkspace;
}

test("Discord match undo tombstones prevent a stale Coach HQ copy from restoring a removed match", async () => {
  const merge = await syncMerge();
  const removed = { id: "match-1", clientId: "client-1", updatedAt: "2026-09-07T12:00:00.000Z" };
  const local = {
    matches: [removed],
    discordMatchUndoLog: [],
    cloud: { revision: 1 },
  };
  const remote = {
    matches: [],
    discordMatchUndoLog: [{ id: "undo-1", match: removed, removedAt: "2026-09-07T13:00:00.000Z" }],
    cloud: { revision: 2 },
  };
  const merged = merge(local, remote);
  assert.equal(merged.matches.length, 0);
  assert.equal(merged.discordMatchUndoLog.length, 1);
  assert.equal(merged.discordMatchUndoLog[0].match.id, "match-1");
});
