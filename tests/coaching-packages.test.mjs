import test from "node:test";
import assert from "node:assert/strict";
import { coachingPackages, matchingPackages } from "../apps/shared/coaching-packages.mjs";
import { coachingPreset } from "../apps/shared/coaching-focus.mjs";
import { readFile } from "node:fs/promises";

test("duo picker shows enabled, established pairs with their own prices", () => {
  const players = ["a", "b", "c", "d", "e"].map(id => ({ id, name: id.toUpperCase() }));
  const coaches = players.map(({ id }) => ({ playerId: id, enabled: id !== "e" }));
  const coachingDuos = [
    { firstCoachId: "a", secondCoachId: "b", enabled: false },
    { firstCoachId: "a", secondCoachId: "e" },
    { firstCoachId: "a", secondCoachId: "b", price: "$30" },
    { firstCoachId: "b", secondCoachId: "c" },
    { firstCoachId: "c", secondCoachId: "d", price: "$45" },
  ];
  const catalog = coachingPackages({}, { coaches }, {}, { players, coachingDuos });
  const options = matchingPackages(catalog, { game: "Overwatch", service: "Coaching duo", coachingFocus: "Both" });
  assert.deepEqual(options.map(item => [item.name, item.price]), [["A + B", "$30"], ["C + D", "$45"]]);
});

test("every individual package on the Compare page can be reached from its own button", async () => {
  const read = async name => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
  const [guide, roster] = await Promise.all([read("coaching-guide"), read("players")]);
  const catalog = coachingPackages(guide, {}, {}, roster);
  for (const service of guide.services.filter(item => item.enabled !== false && item.format === "Individual coaching")) {
    const params = new URL(service.ctaUrl, "https://site.invalid").searchParams;
    const preset = coachingPreset(params);
    assert.ok(preset.focus, `${service.name}: the button needs focus=mechanics, gamesense or both`);
    const coach = params.get("coach");
    if (coach) assert.ok(roster.players.some(player => player.id === coach), `${service.name}: unknown coach ${coach}`);
    const options = matchingPackages(catalog, {
      service: preset.service, game: preset.game, coachingFocus: preset.focus, preferredCoachId: coach || "",
    });
    assert.ok(options.some(item => item.id === "guide:" + service.id), `${service.name}: package is not offered`);
  }
});

test("one coach's package is never the only choice before that coach is picked", () => {
  const catalog = [{ id: "guide:tank", service: "Individual coaching", name: "Tank", price: "$20", game: "Overwatch", focus: "gamesense", coach: "santana" }];
  const ids = preferredCoachId => matchingPackages(catalog, {
    service: "Individual coaching", game: "Overwatch", coachingFocus: "Gamesense", preferredCoachId,
  }).map(item => item.id);
  assert.deepEqual(ids(""), ["guide:tank", "quote:Individual coaching"]);
  assert.deepEqual(ids("santana"), ["guide:tank"]);
  assert.deepEqual(ids("ash"), ["quote:Individual coaching"]);
});
