import { esc, loadJson, longDate } from "./ui.js";
import { GAME_PAGES } from "./openings.js";

async function renderAbout() {
  const container = document.getElementById("about-content");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "about")) {
    renderPageUnavailable(container);
    return;
  }
  try {
    const [about, roster, partners] = await Promise.all([
      loadJson("about"), loadJson("players").catch(() => ({})), loadJson("partners").catch(() => ({})),
    ]);
    const facts = [
      ["Founded", esc(longDate(about.founded))],
      ["Coaches", Object.entries(GAME_PAGES).map(([game, path]) => `<a href="${path}">${esc(game)}</a>`).join(", ")],
      ["On the team", roster.players?.length ? `<a href="roster.html">${roster.players.length} people</a>` : ""],
      ["Partners", (partners.partners || []).filter(item => item.enabled !== false).map(item => `<a href="partners.html">${esc(item.name)}</a>`).join(", ")],
    ].filter(([, value]) => value);
    container.innerHTML = `
      <section class="box"><h2 class="box-title">Our story</h2>
        <div class="box-body prose">${String(about.story || "").split(/\n+/).filter(text => text.trim()).map(text => `<p>${text.trim()}</p>`).join("")}</div></section>
      <section class="box"><h2 class="box-title">At a glance</h2>
        <div class="box-body"><dl class="facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl></div></section>`;
  } catch (error) {
    container.innerHTML = '<div class="box"><p class="box-body">Couldn’t load this page right now.</p></div>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderAbout);
