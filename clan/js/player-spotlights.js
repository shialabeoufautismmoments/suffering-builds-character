import { esc, lines, loadJson, photoHtml, publicResults, resultLink } from "./ui.js";

let results = [];
const options = values => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b))
  .map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join("");

const resultHtml = item => `<article class="box match">
  <h2 class="box-title">${esc(item.playerName)}${item.featured ? '<span class="tag">Featured</span>' : ""}</h2>
  <div class="box-body">
    ${photoHtml(item.playerName, item.photo)}
    <div class="match-score">
      <div><small>Before</small><strong>${esc(item.startingPoint || "—")}</strong></div>
      <span class="arrow" aria-hidden="true"></span>
      <div><small>After</small><strong>${esc(item.result || "—")}</strong></div>
      ${item.timeframe ? `<div class="took"><small>Took</small><strong>${esc(item.timeframe)}</strong></div>` : ""}
    </div>
    <div class="match-about">
      ${item.homeText || item.summary ? `<p>${esc(item.homeText || item.summary)}</p>` : ""}
      <dl class="facts">
        ${[["Game", item.game], ["Coaching", item.coachingType], ["Coaches", item.coaches], ["Worked on", lines(item.focusAreas).join(", ")]]
          .filter(([, value]) => value).map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`).join("")}
      </dl>
      <a class="hero-button" href="${resultLink(item)}" aria-label="Read the full story of ${esc(item.playerName)}">Read the full story</a>
    </div>
  </div>
</article>`;

function showResults() {
  const value = id => document.getElementById(id).value;
  const query = value("results-search").trim().toLowerCase();
  const shown = results.filter(item => {
    const text = [item.playerName, item.summary, item.game, item.coachingType, item.coaches, item.startingPoint, item.result, item.focusAreas].join(" ").toLowerCase();
    return (!query || text.includes(query)) && (!value("results-game") || item.game === value("results-game")) &&
      (!value("results-type") || item.coachingType === value("results-type")) &&
      (!value("results-focus") || lines(item.focusAreas).includes(value("results-focus")));
  });
  document.getElementById("results-count").textContent = `${shown.length} result${shown.length === 1 ? "" : "s"}`;
  document.getElementById("results-list").innerHTML = shown.map(resultHtml).join("") ||
    '<div class="box"><p class="box-body">No results match those filters.</p></div>';
}

async function renderSpotlights() {
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "spotlights")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    results = publicResults(await loadJson("spotlights"));
    document.getElementById("results-game").insertAdjacentHTML("beforeend", options(results.map(item => item.game)));
    document.getElementById("results-type").insertAdjacentHTML("beforeend", options(results.map(item => item.coachingType)));
    document.getElementById("results-focus").insertAdjacentHTML("beforeend", options(results.flatMap(item => lines(item.focusAreas))));
    for (const id of ["results-search", "results-game", "results-type", "results-focus"]) {
      document.getElementById(id).addEventListener(id === "results-search" ? "input" : "change", showResults);
    }
    showResults();
  } catch (error) {
    document.getElementById("results-list").innerHTML = '<div class="box"><p class="box-body">Couldn’t load player results right now.</p></div>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderSpotlights);
