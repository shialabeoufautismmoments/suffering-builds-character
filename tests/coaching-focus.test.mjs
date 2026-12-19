import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { coachingPreset } from "../apps/shared/coaching-focus.mjs";
import guide from "../data/coaching-guide.json" with { type: "json" };
import roster from "../data/players.json" with { type: "json" };

const preset = href => coachingPreset(new URL(href.replaceAll("&amp;", "&"), "https://site.test").searchParams);

test("individual coaching links and the Overwatch duo set focus and format independently", () => {
  const service = id => guide.services.find(item => item.id === id && item.enabled !== false);
  assert.deepEqual(preset(service("mechanics").ctaUrl), { game: "", focus: "Mechanics", service: "Individual coaching" });
  assert.deepEqual(preset(service("gamesense").ctaUrl), { game: "Overwatch", focus: "Gamesense", service: "Individual coaching" });
  const duo = roster.coachingDuos.find(item => item.name === service("duo").sourceName);
  for (const link of [duo.ctaUrl, service("duo").ctaUrl, "?service=duo"]) {
    assert.deepEqual(preset(link), { game: "Overwatch", focus: "Both", service: "Coaching duo" });
  }
  assert.deepEqual(preset("?focus=both&service=individual"), { game: "Overwatch", focus: "Both", service: "Individual coaching" });
});

test("a conflicting link cannot preselect an unsupported focus or duo", () => {
  assert.deepEqual(preset("?game=Valorant&focus=gamesense&service=duo"), { game: "Valorant", focus: "", service: "" });
  assert.deepEqual(preset("?focus=mechanics&service=duo"), { game: "", focus: "Mechanics", service: "" });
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
    assert.deepEqual(focuses, new Set(game === "Overwatch" ? ["Mechanics", "Gamesense", "Both"] : ["Mechanics"]));
    if (game === "Overwatch") {
      for (const href of hrefs.filter(href => preset(href).focus)) {
        assert.equal(preset(href).service, "Individual coaching");
        assert.equal(new URL(href.replaceAll("&amp;", "&"), "https://site.test").searchParams.get("coach"), "psev");
      }
    }
  });
}
