import {
  askRow, boothHtml, esc, loadJson, loadServices, longDate, playerLink, priceHtml, publicResults, resultLink, serviceRow, sessionTable
} from "./ui.js";
import { GAME_PAGES, OPENING_LABELS, showOpenings } from "./openings.js";

// Everything on the homepage that comes from the owner panel, apart from the booking form.
const byDate = (a, b) => String(b.date || "").localeCompare(String(a.date || ""));
const fill = (id, html) => {
  const element = document.getElementById(id);
  if (html) element.innerHTML = html;
  else element.closest(".box").hidden = true;
};

// The same coaches that Coach HQ lists for availability.
function boothCoaches(players, listings) {
  const listed = new Set((listings.coaches || []).filter(coach => coach.enabled !== false).map(coach => coach.playerId));
  return players.filter(player => player.includeInAvailability === true || listed.has(player.id));
}

function showBooths(players, listings) {
  const row = document.getElementById("booths");
  const coaches = boothCoaches(players, listings);
  if (!coaches.length) return;
  row.innerHTML = coaches.map(coach => `<a class="booth" href="${playerLink(coach)}">
    ${boothHtml(coach.id)}
    <span class="booth-name"><span class="led" data-coach="${esc(coach.id)}"></span>${esc(coach.name)}</span>
    <span class="booth-role">${esc(coach.role)}<br />${esc(coach.game)}</span>
    <span class="sr-only" data-coach-availability="${esc(coach.id)}">${OPENING_LABELS.ask}</span>
  </a>`).join("");
  showOpenings();
  lightBooths();
}

function showSessions(services) {
  const covered = new Set(services.flatMap(service => service.games));
  const others = Object.keys(GAME_PAGES).filter(game => !covered.has(game));
  fill("home-sessions", sessionTable([
    ...services.map(serviceRow),
    askRow([...others, others.length ? "anything else" : "Anything else"].join(", "), "Tell us what you play. We’ll confirm the price with you on Discord."),
  ]));
  const prices = services.map(service => /^\$(\d+(?:\.\d+)?) USD\/session/i.exec(service.price || "")).filter(Boolean).map(match => Number(match[1]));
  if (prices.length) document.getElementById("home-from").textContent = `From $${Math.min(...prices)} USD a session.`;
}

function showResults(results) {
  fill("home-results", results.length && `<table class="table results">
    <thead><tr><th scope="col">Player</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Took</th></tr></thead>
    <tbody>${results.map(item => `<tr><td><a href="${resultLink(item)}"><strong>${esc(item.playerName)}</strong></a></td>
      <td>${esc(item.startingPoint || "—")}</td><td><strong>${esc(item.result || "—")}</strong></td><td>${esc(item.timeframe || "—")}</td></tr>`).join("")}</tbody>
  </table>
  <div class="box-body">
    ${results.filter(item => item.homeText).map(item => `<p>${esc(item.homeText)}</p>`).join("")}
    <p>Results depend on the player and the practice, and we don’t guarantee a rank.</p>
  </div>`);
}

const post = (title, href, note, text) => `<article class="post">
  <h3>${href ? `<a href="${esc(href)}"${/^https?:/i.test(href) ? ' target="_blank" rel="noopener"' : ""}>${esc(title)}</a>` : esc(title)}</h3>
  ${note ? `<p class="note">${esc(note)}</p>` : ""}
  ${text ? `<p>${linkifyPlainText(text)}</p>` : ""}
</article>`;

const showNews = news => fill("home-news", [...news].sort(byDate).slice(0, 2)
  .map(item => post(item.title, "news.html", `Posted ${longDate(item.date)}`, item.body)).join(""));

const showVods = reviews => fill("home-vods", reviews.filter(item => item.enabled !== false).sort(byDate).slice(0, 2)
  .map(item => post(item.title, item.docUrl, longDate(item.date), item.summary)).join(""));

const showTeams = team => fill("home-teams", (team.packages || []).filter(item => item.enabled !== false)
  .map(item => `<div class="plan"><strong class="plan-name">${esc(item.name)}</strong><div class="price">${priceHtml(item.price, "Team coaching")}</div>
    ${item.tagline ? `<p>${esc(item.tagline)}</p>` : ""}</div>`).join(""));

// Short pieces of the full testimonials on the coaching page.
function clip(text, limit = 150) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : flat.slice(0, limit).replace(/\s+\S*$/, "") + "…";
}
const showShouts = testimonials => fill("home-shouts", testimonials.filter(item => item.enabled !== false).slice(0, 3)
  .map(item => `<li><p><strong>${esc(item.name)}:</strong> ${esc(clip(item.quote))}</p></li>`).join(""));

function setupPoll() {
  const form = document.getElementById("home-poll");
  form.addEventListener("submit", event => {
    event.preventDefault();
    const vote = new FormData(form).get("fault");
    for (const answer of form.querySelectorAll("[data-answer]")) answer.hidden = answer.dataset.answer !== vote;
    form.querySelector("button").textContent = "Vote again";
  });
}

function setupLinkToUs() {
  const field = document.getElementById("link-code");
  const button = document.getElementById("link-copy");
  field.value = `<a href="https://sbchone.com"><img src="https://sbchone.com/assets/pixel/hone-88x31.png" width="88" height="31" alt="Hone"></a>`;
  button.addEventListener("click", async () => {
    field.select();
    try {
      await navigator.clipboard.writeText(field.value);
      button.textContent = "Copied";
    } catch (error) {
      button.textContent = "Press Ctrl+C";
    }
  });
}

export async function renderHomeBlocks(site) {
  setupPoll();
  setupLinkToUs();
  const load = (file, empty) => loadJson(file).catch(error => { console.error(error); return empty; });
  const [offers, listings, results, news, vods] = await Promise.all([
    loadServices().catch(error => { console.error(error); return null; }),
    load("testimonials", {}), load("spotlights", {}), load("news", {}), load("vod-reviews", {}),
  ]);
  if (offers) {
    showBooths(offers.roster.players || [], listings);
    showSessions(offers.services);
    if (isPageDisabled(site, "team-coaching")) fill("home-teams", "");
    else showTeams(offers.team);
  }
  showResults(isPageDisabled(site, "spotlights") ? [] : publicResults(results).slice(0, 3));
  showNews(isPageDisabled(site, "news") ? [] : news.news || []);
  showVods(isPageDisabled(site, "vod-reviews") ? [] : vods.reviews || []);
  showShouts(isPageDisabled(site, "coaching") ? [] : listings.testimonials || []);
}

// The lamp on each booth follows that coach's availability.
function lightBooths() {
  for (const lamp of document.querySelectorAll(".led[data-coach]")) {
    const label = document.querySelector(`[data-coach-availability="${CSS.escape(lamp.dataset.coach)}"]`);
    lamp.dataset.state = label?.dataset.state || "ask";
  }
}
document.addEventListener("openings", lightBooths);
