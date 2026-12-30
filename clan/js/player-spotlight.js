import { esc, lines, loadJson, markdown, photoHtml } from "./ui.js";

const missing = (container, message) => {
  container.innerHTML = `<div class="box"><p class="box-body">${message} <a href="player-spotlights.html">Back to the results</a></p></div>`;
};

const documentHtml = url => url ? `<section class="box"><h2 class="box-title">Document</h2><div class="box-body">
  <iframe class="pdf" src="${esc(url)}" title="Document attachment"></iframe>
  <p><a href="${esc(url)}" target="_blank" rel="noopener" download>Download the document</a></p></div></section>` : "";

async function renderSpotlight() {
  const slug = new URLSearchParams(window.location.search).get("slug");
  const container = document.getElementById("spotlight-content");
  const heading = document.querySelector("[data-page-heading]");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "spotlights")) {
    renderPageUnavailable(container);
    return;
  }
  let item;
  try {
    const data = await loadJson("spotlights");
    item = (data.spotlights || []).find(entry => entry.slug === slug);
  } catch (error) {
    missing(container, "Couldn’t load this result right now.");
    console.error(error);
    return;
  }
  if (!item || item.enabled === false || item.consentConfirmed !== true) {
    heading.textContent = "Result not found";
    missing(container, "That player result doesn’t exist.");
    document.title = "Spotlight Not Found — Suffering Builds Character";
    return;
  }

  setMetaTags({ title: `${item.playerName} — Suffering Builds Character`, image: item.photo || undefined });
  heading.textContent = item.playerName;
  document.querySelector("[data-page-intro]").textContent = item.summary || "";

  const metrics = (item.metrics || []).filter(metric => metric.label && (metric.before || metric.after));
  const facts = [["Game", item.game], ["Coaching", item.coachingType], ["Coaches", item.coaches || "HONE coaching team"], ["Took", item.timeframe],
    ["Worked on", lines(item.focusAreas).join(", ")]].filter(([, value]) => value);
  container.innerHTML = `
    <section class="box match">
      <h2 class="box-title">The result</h2>
      <div class="box-body">
        ${photoHtml(item.playerName, item.photo)}
        ${item.startingPoint || item.result ? `<div class="match-score">
          <div><small>Before</small><strong>${esc(item.startingPoint || "—")}</strong></div>
          <span class="arrow" aria-hidden="true"></span>
          <div><small>After</small><strong>${esc(item.result || "—")}</strong></div>
        </div>` : ""}
        <div class="match-about"><dl class="facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl></div>
      </div>
      ${metrics.length ? `<table class="table"><thead><tr><th scope="col">Measured</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>${metrics.map(metric => `<tr><td>${esc(metric.label)}</td><td>${esc(metric.before || "—")}</td><td><strong>${esc(metric.after || "—")}</strong></td></tr>`).join("")}</tbody></table>` : ""}
    </section>
    <section class="box"><h2 class="box-title">The story</h2><div class="box-body prose">${markdown(item.notes)}</div></section>
    ${documentHtml(item.document)}
    <p class="fine">Individual results vary. Improvement depends on practice, consistency, and competitive conditions.</p>`;
}

document.addEventListener("DOMContentLoaded", renderSpotlight);
