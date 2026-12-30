import {
  arrangeServices, discountLabel, esc, icon, isBookable, linkButton, lines, loadServices, priceHtml, serviceFormat, serviceIcon
} from "./ui.js";

function serviceHtml(service) {
  const included = lines(service.features);
  const facts = [
    ["Coach", service.coaches.join(", ") || "Any coach"], ["Game", service.games.join(", ") || "Any game"],
    ["Format", service.format], ["Best for", service.bestFor],
  ].filter(([, value]) => value);
  return `<section class="box offer">
    <h3 class="box-title">${esc(service.name)}${service.featured ? '<span class="tag">Recommended</span>' : ""}</h3>
    <div class="offer-body">
      ${icon(serviceIcon(service))}
      <div class="offer-copy">
        ${service.support ? `<p>${esc(service.support)}</p>` : ""}
        ${included.length ? `<ul class="ticks">${included.map(item => `<li>${esc(item)}</li>`).join("")}</ul>` : ""}
        <dl class="facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>
      </div>
      <div class="offer-buy">
        <div class="price">${priceHtml(service.price, serviceFormat(service))}</div>
        ${service.discounts.length ? `<p class="deal">${esc(discountLabel(service.discounts))}</p>` : ""}
        ${linkButton(service.ctaUrl, service.ctaLabel || (isBookable(service) ? "Book now" : "Send a request"))}
      </div>
    </div>
  </section>`;
}

function toolbarHtml(services) {
  const options = key => [...new Set(services.flatMap(service => service[key]))].sort((a, b) => a.localeCompare(b))
    .map(value => `<option>${esc(value)}</option>`).join("");
  return `<div class="toolbar" role="group" aria-label="Sort and filter packages">
      <label><span>Sort by</span><select id="guide-sort"><option value="">Recommended</option><option value="coach">Coach</option><option value="game">Game</option></select></label>
      <label><span>Coach</span><select id="guide-coach"><option value="">All coaches</option>${options("coaches")}</select></label>
      <label><span>Game</span><select id="guide-game"><option value="">All games</option>${options("games")}</select></label>
      <p class="count" id="guide-count" aria-live="polite"></p>
    </div>`;
}

function renderServices(services) {
  const value = id => document.getElementById(id)?.value || "";
  const shown = arrangeServices(services, { sort: value("guide-sort"), coach: value("guide-coach"), game: value("guide-game") });
  const count = document.getElementById("guide-count");
  if (count) count.textContent = `${shown.length} package${shown.length === 1 ? "" : "s"}`;
  document.getElementById("guide-services").innerHTML = shown.map(serviceHtml).join("") ||
    `<div class="box"><p class="box-body">${services.length ? "No packages match that coach and game." : "No coaching options are published yet."}</p></div>`;
}

async function renderCoachingGuide() {
  const comparison = document.getElementById("coaching-comparison");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "coaching-guide")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const { guide, services } = await loadServices();
    const questions = (guide.faq || []).filter(item => item.enabled !== false);
    comparison.innerHTML = `${guide.intro || services.length > 1 ? `<section class="box"><h2 class="box-title" id="comparison-heading">${esc(guide.eyebrow || "Compare coaching")}</h2>
        ${guide.intro ? `<div class="box-body"><p>${esc(guide.intro)}</p></div>` : ""}
        ${services.length > 1 ? toolbarHtml(services) : ""}</section>` : ""}
      <div id="guide-services"></div>`;
    renderServices(services);
    for (const picker of comparison.querySelectorAll("select")) picker.addEventListener("change", () => renderServices(services));
    document.getElementById("coaching-faq").innerHTML = questions.map((item, index) =>
      `<details${index ? "" : " open"}><summary>${esc(item.question)}</summary><p>${linkifyPlainText(item.answer)}</p></details>`).join("") ||
      '<p class="box-body">No frequently asked questions are published yet.</p>';
    const closing = document.getElementById("coaching-guide-closing");
    closing.hidden = !(guide.closingHeading || guide.closingText || guide.closingUrl);
    closing.innerHTML = `<h2 class="box-title">${esc(guide.closingHeading || "Ready to begin?")}</h2>
      <div class="box-body">${guide.closingText ? `<p>${esc(guide.closingText)}</p>` : ""}${linkButton(guide.closingUrl, guide.closingLabel || "Get started")}</div>`;
  } catch (error) {
    comparison.innerHTML = '<div class="box"><p class="box-body">Couldn’t load the coaching comparison right now.</p></div>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderCoachingGuide);
