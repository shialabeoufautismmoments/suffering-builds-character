import test from "node:test";
import assert from "node:assert/strict";
import {
  applicationLink, arrangeServices, coachingPackages, discountLabel, guideServices, matchingPackages, sessionDiscounts, sessionPrice,
} from "../apps/shared/coaching-packages.mjs";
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

const readData = async name => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), "utf8"));

test("every published package on the Compare page has a button that leads somewhere", async () => {
  const [guide, team, roster] = await Promise.all(["coaching-guide", "team-coaching", "players"].map(readData));
  const services = guideServices(guide, team, roster);
  assert.ok(services.length);
  for (const service of services) assert.ok(service.ctaUrl && service.ctaLabel, `${service.name} has no button`);
});

test("a package linked to an offer that doesn't exist is booked as its own package", () => {
  const roster = {
    players: [{ id: "psev", name: "psev" }, { id: "ash", name: "Ash" }],
    coachingDuos: [{ name: "Real Duo", firstCoachId: "psev", secondCoachId: "ash", price: "$25 USD/Session", ctaUrl: "duo-link" }],
  };
  const bootcamp = {
    id: "camp", name: "Bootcamp", sourceType: "Duo Coaching", sourceName: "Missing Bundle", price: "$200 USD",
    applicationFormat: "Individual coaching", games: ["Overwatch"], focuses: ["Both"], coachIds: ["psev", "ash"],
  };
  const list = service => {
    const guide = { services: [service] };
    return [guideServices(guide, {}, roster)[0], coachingPackages(guide, {}, {}, roster).map(item => item.id)];
  };
  const [card, ids] = list(bootcamp);
  assert.equal(new URL(card.ctaUrl, "https://site.invalid").searchParams.get("package"), "guide:camp");
  assert.deepEqual([card.price, card.ctaLabel, card.coaches, ids], ["$200 USD", "Book now", ["psev", "Ash"], ["guide:camp"]]);

  // A working link, or the owner's own button, is left alone and never listed twice.
  const [linked, linkedIds] = list({ ...bootcamp, sourceName: "Real Duo" });
  assert.deepEqual([linked.price, linked.ctaUrl, linked.coaches, linkedIds], ["$25 USD/Session", "duo-link", ["psev", "Ash"], []]);
  const [own, ownIds] = list({ ...bootcamp, ctaUrl: "https://example.com/camp" });
  assert.deepEqual([own.ctaUrl, ownIds], ["https://example.com/camp", []]);
});

test("a flat package never replaces asking its coach for a single session", () => {
  const camp = { id: "guide:camp", service: "Individual coaching", name: "Bootcamp", price: "$200 USD", games: ["Overwatch"], focuses: ["Both"], coachIds: ["psev", "ash"] };
  const ids = item => matchingPackages([item], {
    service: "Individual coaching", game: "Overwatch", coachingFocus: "Both", preferredCoachId: "psev",
  }).map(option => option.id);
  assert.deepEqual(ids(camp), ["guide:camp", "quote:Individual coaching"]);
  assert.deepEqual(ids({ ...camp, price: "$20 USD/Session" }), ["guide:camp"]);
});

test("packages can be sorted and filtered by coach and game", () => {
  const services = [
    { name: "Tank", coaches: ["Santana"], games: ["Overwatch"] },
    { name: "Open", coaches: [], games: [] },
    { name: "Gamesense", coaches: ["Eff0rt"], games: ["Deadlock"] },
    { name: "Duo", coaches: ["psev", "Ash"], games: ["Overwatch"] },
  ];
  const names = choice => arrangeServices(services, choice).map(service => service.name);
  assert.deepEqual(names(), ["Tank", "Open", "Gamesense", "Duo"]);
  assert.deepEqual(names({ sort: "coach" }), ["Gamesense", "Duo", "Tank", "Open"]);
  assert.deepEqual(names({ sort: "game" }), ["Gamesense", "Duo", "Tank", "Open"]);
  assert.deepEqual(names({ coach: "Ash" }), ["Open", "Duo"]);
  assert.deepEqual(names({ game: "Deadlock", sort: "coach" }), ["Gamesense", "Open"]);
  assert.deepEqual(names({ game: "Deadlock", coach: "Santana" }), ["Open"]);
  assert.equal(services[0].name, "Tank", "the owner's order is kept");
});

test("discounts need a per-session price, and the best one reached applies", () => {
  const steps = [{ sessions: 10, percentOff: 15 }, { sessions: 5, percentOff: 10 }];
  const item = { service: "Coaching duo", price: "$25 USD/Session (2 Session Minimum)", discounts: steps };
  const discounts = sessionDiscounts(item);
  assert.deepEqual(discounts, [{ sessions: 5, percentOff: 10, unitAmount: 2250 }, { sessions: 10, percentOff: 15, unitAmount: 2125 }]);
  assert.equal(discountLabel(discounts), "10% off 5 or more sessions · 15% off 10 or more sessions");
  assert.deepEqual([4, 5, 9, 10, 52].map(count => sessionPrice({ unitAmount: 2500, discounts }, count).unitAmount), [2500, 2250, 2250, 2125, 2125]);
  assert.equal(sessionPrice({ unitAmount: 2500 }, 10).unitAmount, 2500);

  for (const changes of [{ price: "$200 USD" }, { price: "Price on request" }, { service: "Team coaching" }, { discounts: undefined }]) {
    assert.deepEqual(sessionDiscounts({ ...item, ...changes }), []);
  }
  // Mistakes in the owner panel are ignored, and buying more never costs more per session.
  const mistakes = [null, {}, { sessions: 1, percentOff: 10 }, { sessions: 60, percentOff: 10 }, { sessions: 5, percentOff: 0 },
    { sessions: 5, percentOff: 100 }, { sessions: 5, percentOff: -5 }, { sessions: 5, percentOff: 7.5 }, { sessions: 20, percentOff: 5 }];
  assert.deepEqual(sessionDiscounts({ ...item, discounts: [...mistakes, ...steps] }), discounts);
});
