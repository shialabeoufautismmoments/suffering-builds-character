import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { canPreferCoach, coachingPreset } from "../apps/shared/coaching-focus.mjs";
import { applicationLink } from "../apps/shared/coaching-packages.mjs";
import guide from "../data/coaching-guide.json" with { type: "json" };
import roster from "../data/players.json" with { type: "json" };

const preset = href => coachingPreset(new URL(href.replaceAll("&amp;", "&"), "https://site.test").searchParams);

test("individual coaching links and the Overwatch duo set focus and format independently", () => {
  const service = id => guide.services.find(item => item.id === id && item.enabled !== false);
  assert.deepEqual(preset("?focus=mechanics&service=individual"), { game: "", focus: "Mechanics", service: "Individual coaching" });
  assert.deepEqual(preset(applicationLink({ games: ["Deadlock"], focuses: ["Gamesense"] }, "example")), { game: "Deadlock", focus: "Gamesense", service: "Individual coaching" });
  const duo = roster.coachingDuos.find(item => item.name === service("duo").sourceName);
  for (const link of [duo.ctaUrl, service("duo").ctaUrl, "?service=duo"]) {
    assert.deepEqual(preset(link), { game: "Overwatch", focus: "Both", service: "Coaching duo" });
  }
  assert.deepEqual(preset("?focus=both&service=individual"), { game: "", focus: "Both", service: "Individual coaching" });
});

test("an unsupported duo preset preserves the requested game and focus", () => {
  assert.deepEqual(preset("?game=Valorant&focus=gamesense&service=duo"), { game: "Valorant", focus: "Gamesense", service: "" });
  assert.deepEqual(preset("?focus=mechanics&service=duo"), { game: "", focus: "Mechanics", service: "" });
});

test("the focus filters psev without hiding other open coaches or overriding HQ", () => {
  const openings = {
    games: ["Overwatch", "Deadlock", "Valorant", "Apex Legends"],
    entries: [
      { game: "Overwatch", coach: "psev", status: "open" },
      { game: "Deadlock", coach: "psev", status: "open" },
      { game: "Deadlock", coach: "effort", status: "open" },
      { game: "Valorant", coach: "psev", status: "waitlist" },
    ],
  };
  for (const focus of ["Mechanics", "Gamesense", "Both"]) {
    assert.ok(canPreferCoach(openings, "psev", "Overwatch", focus));
    assert.ok(canPreferCoach(openings, "effort", "Deadlock", focus));
    for (const game of ["Deadlock", "Other", "Aim training", "Quake"]) {
      assert.equal(canPreferCoach(openings, "psev", game, focus), focus === "Mechanics");
    }
  }
  assert.equal(canPreferCoach(openings, "psev", "Deadlock", ""), false);
  assert.equal(canPreferCoach(openings, "psev", "valorant", "Mechanics"), false);
  assert.equal(canPreferCoach(openings, "psev", "Apex Legends", "Mechanics"), false);
  assert.equal(canPreferCoach(openings, "effort", "Other", "Mechanics"), false);
});

for (const [slug, game] of [
  ["overwatch", "Overwatch"], ["deadlock", "Deadlock"], ["valorant", "Valorant"], ["apex-legends", "Apex Legends"],
]) {
  test(`${game} application links carry the advertised focus into the form`, async () => {
    const html = await readFile(new URL(`../${slug}-coaching.html`, import.meta.url), "utf8");
    const hrefs = [...html.matchAll(/<a data-apply\b[^>]*href="([^"]+)"/g)].map(match => match[1]);
    const links = hrefs.map(preset);
    assert.ok(links.length >= 2);
    for (const link of links) assert.equal(link.game, game);
    const focuses = new Set(links.map(link => link.focus).filter(Boolean));
    const expected = ["Mechanics"];
    if (game === "Overwatch" || game === "Deadlock") expected.push("Gamesense");
    if (game === "Overwatch") expected.push("Both");
    assert.deepEqual(focuses, new Set(expected));
    assert.ok(links.some(link => !link.focus), "players can apply without a preset focus");
    for (const href of hrefs) assert.doesNotMatch(href, /coach=/);
    if (game === "Overwatch") {
      for (const href of hrefs.filter(href => preset(href).focus)) {
        assert.equal(preset(href).service, "Individual coaching");
      }
    }
  });
}
