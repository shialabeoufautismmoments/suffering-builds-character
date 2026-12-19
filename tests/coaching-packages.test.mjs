import test from "node:test";
import assert from "node:assert/strict";
import { coachingPackages, matchingPackages } from "../apps/shared/coaching-packages.mjs";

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
