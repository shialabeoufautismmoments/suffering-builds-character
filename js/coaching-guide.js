import { arrangeServices, discountLabel, guideServices } from "../apps/shared/coaching-packages.mjs";

function guideLines(value) {
  return String(value || "").split("\n").map(line => line.trim()).filter(Boolean);
}

function guideServiceHtml(service) {
  const features = guideLines(service.features);
  return `<article class="coaching-compare-card${service.featured ? " featured" : ""}">
    ${service.featured ? '<div class="pricing-badge">Recommended</div>' : ""}
    <div class="coaching-compare-head"><h3>${escapeSiteHtml(service.name)}</h3><strong>${escapeSiteHtml(service.price || "Price on request")}</strong>
      ${service.discounts.length ? `<p class="session-discounts">${escapeSiteHtml(discountLabel(service.discounts))}</p>` : ""}</div>
    ${service.bestFor ? `<p class="coaching-compare-best"><span>Best for</span>${escapeSiteHtml(service.bestFor)}</p>` : ""}
    <dl class="coaching-compare-facts">
      <div><dt>Coach</dt><dd>${escapeSiteHtml(service.coaches.join(", ") || "Any coach")}</dd></div>
      <div><dt>Game</dt><dd>${escapeSiteHtml(service.games.join(", ") || "Any game")}</dd></div>
      <div><dt>Format</dt><dd>${escapeSiteHtml(service.format || "")}</dd></div>
      ${service.support ? `<div><dt>Support</dt><dd>${escapeSiteHtml(service.support)}</dd></div>` : ""}
    </dl>
    ${features.length ? `<ul class="pricing-features">${features.map(feature => `<li>${escapeSiteHtml(feature)}</li>`).join("")}</ul>` : ""}
    ${service.ctaUrl ? `<a class="hero-button${service.featured ? "" : " hero-button-secondary"}" href="${escapeSiteHtml(service.ctaUrl)}">${escapeSiteHtml(service.ctaLabel || "Learn More")}</a>` : ""}
  </article>`;
}

function guideToolbarHtml(services) {
  const options = key => [...new Set(services.flatMap(service => service[key]))].sort((a, b) => a.localeCompare(b))
    .map(value => `<option>${escapeSiteHtml(value)}</option>`).join("");
  return `<div class="results-toolbar coaching-toolbar" role="group" aria-label="Sort and filter packages">
      <label><span>Sort by</span><select id="guide-sort"><option value="">Recommended</option><option value="coach">Coach</option><option value="game">Game</option></select></label>
      <label><span>Coach</span><select id="guide-coach"><option value="">All coaches</option>${options("coaches")}</select></label>
      <label><span>Game</span><select id="guide-game"><option value="">All games</option>${options("games")}</select></label>
    </div>
    <p class="results-count" id="guide-count" aria-live="polite"></p>`;
}

function renderGuideServices(services) {
  const value = id => document.getElementById(id)?.value || "";
  const shown = arrangeServices(services, { sort: value("guide-sort"), coach: value("guide-coach"), game: value("guide-game") });
  const count = document.getElementById("guide-count");
  if (count) count.textContent = `${shown.length} package${shown.length === 1 ? "" : "s"}`;
  document.getElementById("guide-services").innerHTML = shown.map(guideServiceHtml).join("") ||
    `<p>${services.length ? "No packages match that coach and game." : "No coaching options are published yet."}</p>`;
}

async function renderCoachingGuide() {
  const comparison = document.getElementById("coaching-comparison");
  const faq = document.getElementById("coaching-faq");
  const closing = document.getElementById("coaching-guide-closing");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "coaching-guide")) {
    renderPageUnavailable(comparison);
    return;
  }

  try {
    const [data, players, team] = await Promise.all([
      fetch("data/coaching-guide.json", { cache: "no-store" }).then(response => response.json()),
      fetch("data/players.json", { cache: "no-store" }).then(response => response.json()),
      fetch("data/team-coaching.json", { cache: "no-store" }).then(response => response.json())
    ]);
    const services = guideServices(data, team, players);
    const questions = (data.faq || []).filter(item => item.enabled !== false);
    comparison.innerHTML = `<div class="coaching-guide-intro"><div class="coaching-intake-kicker">${escapeSiteHtml(data.eyebrow || "COMPARE COACHING")}</div><h2 id="comparison-heading">Find the right level of support</h2><p>${escapeSiteHtml(data.intro || "")}</p></div>
      ${services.length > 1 ? guideToolbarHtml(services) : ""}
      <div class="coaching-compare-grid" id="guide-services"></div>`;
    renderGuideServices(services);
    for (const picker of comparison.querySelectorAll("select")) picker.addEventListener("change", () => renderGuideServices(services));
    faq.innerHTML = questions.length ? questions.map((item, index) => `<details class="coaching-faq-item" ${index === 0 ? "open" : ""}><summary>${escapeSiteHtml(item.question)}</summary><p>${linkifyPlainText(item.answer)}</p></details>`).join("") : "<p>No frequently asked questions are published yet.</p>";
    closing.innerHTML = `<h2>${escapeSiteHtml(data.closingHeading || "Ready to begin?")}</h2><p>${escapeSiteHtml(data.closingText || "")}</p>${data.closingUrl ? `<a class="hero-button" href="${escapeSiteHtml(data.closingUrl)}">${escapeSiteHtml(data.closingLabel || "Get Started")}</a>` : ""}`;
  } catch (error) {
    comparison.innerHTML = "<p>Couldn't load the coaching comparison right now.</p>";
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderCoachingGuide);
