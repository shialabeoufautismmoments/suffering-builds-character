import { setupBookingForm } from "./booking-form.js";

function formatDate(iso) {
  return new Date(iso + "T00:00:00").toLocaleDateString(undefined, {
    year: "numeric", month: "long", day: "numeric"
  });
}

const HOME_TILE_DESCRIPTIONS = {
  roster: "Meet the team",
  news: "Announcements & updates",
  staff: "Leadership & staff",
  about: "Our story",
  partners: "Who backs us",
  wiki: "Strategy & reference notes",
  "vod-reviews": "Public VOD breakdowns",
  threads: "Unrolled Twitter/X threads",
  roadmap: "What's coming next",
  coaching: "Get personalized feedback",
  spotlights: "See real player development",
  "how-it-works": "Understand the coaching process",
  "team-coaching": "Build a stronger roster",
  "client-login": "Open your coaching workspace"
};

function quickLinksHtml(site) {
  const priority = ["coaching", "spotlights", "how-it-works", "team-coaching", "roster", "client-login"];
  const navigation = new Map((site?.navigation || []).map(item => [item.id, item]));
  return priority
    .map(id => navigation.get(id))
    .filter(item => item && item.enabled !== false && item.path)
    .map(item => `
      <a class="card-list-item" href="${item.path}">
      <h3>${escapeSiteHtml(item.label)}</h3>
        ${HOME_TILE_DESCRIPTIONS[item.id] ? `<p>${HOME_TILE_DESCRIPTIONS[item.id]}</p>` : ""}
      </a>
    `).join("");
}

function renderHomeProof(spotlightsData) {
  const section = document.getElementById("home-proof-section");
  const grid = document.getElementById("home-proof-grid");
  const publicResults = (spotlightsData.spotlights || []).filter(item => item.enabled !== false && item.consentConfirmed === true);
  const results = publicResults.sort((a, b) => Number(!!b.featured) - Number(!!a.featured)).slice(0, 2);
  section.hidden = !results.length;
  grid.innerHTML = results.map(spotlight => `
    <a class="home-result-card" href="player-spotlight.html?slug=${encodeURIComponent(spotlight.slug)}">
      <div class="home-proof-kicker">PLAYER RESULT</div>
      <div class="home-result-content">
        ${spotlight.photo ? `<img src="${spotlight.photo}" alt="${spotlight.playerName}" />` : ""}
        <div><strong>${spotlight.summary || spotlight.result || spotlight.playerName}</strong><span>${spotlight.playerName} &middot; Read the result &rarr;</span></div>
      </div>
    </a>`).join("");
}

async function renderHomeContent() {
  const [newsData, spotlightsData] = await Promise.all([
    fetch("data/news.json", { cache: "no-store" }).then(res => res.json()).catch(() => ({ news: [] })),
    fetch("data/spotlights.json", { cache: "no-store" }).then(res => res.json()).catch(() => ({ spotlights: [] }))
  ]);

  const newsTeaser = document.getElementById("home-news-teaser");
  const items = [...(newsData.news || [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 2);
  newsTeaser.innerHTML = items.length ? items.map(n => `
    <article class="news-item">
      <div class="news-date">${formatDate(n.date)}</div>
      <h3>${escapeSiteHtml(n.title)}</h3>
      <p>${linkifyPlainText(n.body)}</p>
    </article>
  `).join("") : "<p>No announcements yet.</p>";

  renderHomeProof(spotlightsData);
  for (const image of document.querySelectorAll(".home-result-card img")) {
    const fallback = () => image.remove();
    if (image.complete && !image.naturalWidth) fallback();
    else image.addEventListener('error', fallback, { once: true });
  }
}

async function renderHome() {
  const { site } = await window.__siteDataPromise;

  if (isPageDisabled(site, "home")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }

  const linksEl = document.getElementById("home-links");
  if (linksEl) linksEl.innerHTML = quickLinksHtml(site);
  await setupBookingForm(site);
  await renderHomeContent();

  // Player results expand after their data loads. Restore
  // direct links to the form after that reflow so the sticky header does not
  // leave applicants several sections above it.
  if (window.location.hash === "#coaching-intake") {
    requestAnimationFrame(() => document.getElementById("coaching-intake")?.scrollIntoView());
  }
}

document.addEventListener("DOMContentLoaded", renderHome);
