import test from "node:test";
import assert from "node:assert/strict";
import { applicationLink, coachingPackages, matchingPackages } from "../apps/shared/coaching-packages.mjs";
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
  for (const service of guide.services.filter(item => item.enabled !== false && item.sourceType === "Manual")) {
    const params = new URL(applicationLink(service, "guide:" + service.id), "https://site.invalid").searchParams;
    const preset = coachingPreset(params);
    preset.focus ||= service.focuses?.[0] || "Mechanics";
    preset.game ||= service.games?.[0] || service.additionalGames?.split(",")[0] || "Overwatch";
    const coach = params.get("coach");
    if (coach) assert.ok(roster.players.some(player => player.id === coach), `${service.name}: unknown coach ${coach}`);
    const options = matchingPackages(catalog, {
      service: preset.service, game: preset.game, coachingFocus: preset.focus, preferredCoachId: coach || "",
    });
    assert.ok(options.some(item => item.id === "guide:" + service.id), `${service.name}: package is not offered`);
  }
});

test("one coach's package is never the only choice before that coach is picked", () => {
  const catalog = [{ id: "guide:tank", service: "Individual coaching", name: "Tank", price: "$20", games: ["Overwatch"], focuses: ["Gamesense"], coachIds: ["santana"] }];
  const ids = preferredCoachId => matchingPackages(catalog, {
    service: "Individual coaching", game: "Overwatch", coachingFocus: "Gamesense", preferredCoachId,
  }).map(item => item.id);
  assert.deepEqual(ids(""), ["guide:tank", "quote:Individual coaching"]);
  assert.deepEqual(ids("santana"), ["guide:tank"]);
  assert.deepEqual(ids("ash"), ["quote:Individual coaching"]);
});

test("owner assignments filter by coach, openings, game, format and focus", () => {
  const item = {
    sourceType: "Manual", id: "review", name: "Review", price: "$40", applicationFormat: "Monthly development plan",
    games: ["Overwatch", "Deadlock"], additionalGames: "Quake, Halo", coachIds: ["effort", "santana"],
    focuses: ["Gamesense", "Both"],
  };
  const catalog = coachingPackages({ services: [item, { ...item, enabled: false, id: "disabled" }] }, {}, {}, { players: [] });
  assert.equal(catalog.length, 1);
  const matches = changes => matchingPackages(catalog, {
    game: "Overwatch", service: item.applicationFormat, coachingFocus: "Gamesense",
    availableCoachIds: ["santana"], ...changes,
  }).find(option => option.id === "guide:review");
  assert.equal(matches({ preferredCoachId: "santana" }).price, "$40");
  assert.deepEqual(matches({ game: " hALo ", coachingFocus: "Both" }).coachIds, ["santana"]);
  for (const change of [{ preferredCoachId: "ash" }, { preferredCoachId: "effort" }, { game: "Valorant" },
    { coachingFocus: "Mechanics" }, { service: "Team coaching" }, { availableCoachIds: [] }]) {
    assert.equal(matches(change), undefined);
  }
  const params = new URL(applicationLink(item, "guide:review"), "https://site.invalid").searchParams;
  assert.equal(params.get("package"), "guide:review");
  assert.equal(params.get("coach"), null);
  assert.equal(coachingPreset(params).service, item.applicationFormat);
});

test("blank assignment fields allow any game, while psev retains the mechanics rule", () => {
  const catalog = coachingPackages({}, { packages: [{ name: "Open" }, { name: "Limited", coachIds: ["psev"] }] }, {}, { players: [] });
  const request = { game: "Valorant", coachingFocus: "Gamesense", service: "Individual coaching" };
  assert.deepEqual(matchingPackages(catalog, request).map(item => item.name), ["Open"]);
  assert.equal(matchingPackages(catalog, { ...request, game: "Overwatch" }).length, 2);
});
