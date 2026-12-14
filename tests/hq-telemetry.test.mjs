import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const scripts = await Promise.all(["web-api.js", "js/telemetry.js"].map(file =>
  readFile(new URL("../apps/hq/" + file, import.meta.url), "utf8")));

function harness({ directory = true } = {}) {
  const state = { client: { id: "a" }, saves: 0, scenarios: [], messages: [] };
  const context = vm.createContext({
    window: {},
    document: {
      createElement() {
        const input = new EventTarget();
        if (directory) input.webkitdirectory = false;
        input.click = () => { state.picker = input; };
        input.remove = () => { state.attached = null; };
        return input;
      },
      body: { appendChild(input) { state.attached = input; } },
    },
    UI: { renderers: {}, refresh() {}, toast(message) { state.messages.push(message); } },
    activeClient: () => state.client,
    ensureScenario: name => state.scenarios.push(name),
    saveDB: () => { state.saves++; },
  });
  state.telemetry = vm.runInContext(scripts.join("\n") + "\nTelemetry", context);
  state.api = context.window.api;
  state.select = files => {
    state.picker.files = files;
    state.picker.dispatchEvent(new Event("change"));
  };
  return state;
}

const run = (date, score) => ({
  name: `Pasu - Challenge - ${date}-10.11.12 Stats.csv`,
  text: async () => `Score:, ${score}\r\nShots:, 50\r\nHits:, 25`,
});

test("Telemetry opens the folder picker during the click and imports only run CSVs", async () => {
  const h = harness();
  const pending = h.telemetry.import();
  assert.equal(h.picker, h.attached);
  assert.equal(h.picker.type, "file");
  assert.equal(h.picker.webkitdirectory, true);
  h.select([
    run("2026.12.14", 120.5), run("2026.12.13", 100), run("2026.12.12", "-"),
    { name: "unrelated.csv", text: () => assert.fail("Unrelated file read") },
  ]);
  await pending;
  assert.equal(h.attached, null);
  assert.equal(h.saves, 1);
  assert.equal(h.client.prs.Pasu.pr, 120.5);
  assert.equal(h.client.prs.Pasu.plays, 2);
  assert.equal(h.client.prHistory.Pasu[0].pr, 100);
  assert.equal(h.client.activity["2026.12.14"], 1);
  assert.equal(h.telemetry.session.byScenario.Pasu[0].hits, 25);
});

test("The CSV fallback supports cancellation, retry and an unrecognised folder", async () => {
  const h = harness({ directory: false });
  const first = h.telemetry.import();
  assert.equal(h.picker.multiple, true);
  assert.match(h.picker.accept, /\.csv/);
  h.picker.dispatchEvent(new Event("cancel"));
  await first;
  assert.equal(h.attached, null);
  assert.equal(h.messages.length, 0);
  const retry = h.telemetry.import();
  h.select([{ name: "notes.txt" }]);
  await retry;
  assert.match(h.messages[0], /No KovaaK's stats/);
  assert.equal(h.saves, 0);
});

test("An unreadable file or a client switch cannot save partial or misplaced stats", async () => {
  const h = harness();
  const original = h.client;
  original.prs = { existing: { pr: 42 } };
  const button = {};
  const pending = h.telemetry.import(button);
  h.select([
    ...Array.from({ length: 35 }, () => run("2026.12.14", 50)),
    { ...run("2026.12.13", 60), text: async () => { throw new Error("Read failed"); } },
  ]);
  await pending;
  assert.match(h.messages[0], /Could not read/);
  assert.equal(button.disabled, false);
  const retry = h.telemetry.import(button);
  h.select([run("2026.12.14", 100)]);
  h.client = { id: "b" };
  await retry;
  assert.match(h.messages[1], /active client changed/);
  assert.equal(original.prs.existing.pr, 42);
  assert.equal(h.client.prs, undefined);
  assert.equal(h.saves, 0);
  assert.deepEqual(h.scenarios, []);
});

test("Telemetry handles API errors and the desktop file format", async () => {
  const h = harness();
  h.api.readStatsFolder = async () => ({ success: false, msg: "Unavailable" });
  await h.telemetry.import();
  assert.equal(h.messages[0], "Unavailable");
  assert.equal(h.saves, 0);
  h.api.readStatsFolder = async () => [{ name: run("2026.12.14", 5).name, content: "Score:, 5" }];
  await h.telemetry.import();
  assert.equal(h.client.prs.Pasu.pr, 5);
});
