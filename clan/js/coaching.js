import { applicationLink, discountLabel, oneTimeCharge, sessionDiscounts } from "../../apps/shared/coaching-packages.mjs";
import { boothHtml, esc, flag, linkButton, lines, loadJson, playerLink, priceHtml } from "./ui.js";

const bulletList = text => {
  const items = lines(text);
  return items.length ? `<ul class="ticks">${items.map(item => `<li>${item}</li>`).join("")}</ul>` : "";
};

function dealHtml(service, { price, discounts }) {
  const label = discountLabel(sessionDiscounts({ service, price, discounts }));
  return label ? `<p class="deal">${esc(label)}</p>` : "";
}

function resolveCoaches(coaches, players) {
  return coaches
    .filter(coach => coach.enabled !== false)
    .map(coach => ({ ...coach, player: players.find(player => player.id === coach.playerId) }))
    .filter(coach => {
      if (!coach.player) console.error(`Coach entry references unknown player ID "${coach.playerId}"`);
      return Boolean(coach.player);
    });
}

function validCoachingDuos(duos, resolvedCoaches) {
  const coachesById = new Map(resolvedCoaches.map(coach => [coach.playerId, coach]));
  const pairedCoachIds = new Set();
  return (duos || []).filter(duo => duo.enabled !== false).map(duo => {
    const first = coachesById.get(duo.firstCoachId);
    const second = coachesById.get(duo.secondCoachId);
    if (!first || !second || first.playerId === second.playerId) {
      console.error(`Invalid coaching duo: "${duo.firstCoachId || ""}" + "${duo.secondCoachId || ""}"`);
      return null;
    }
    if (pairedCoachIds.has(first.playerId) || pairedCoachIds.has(second.playerId)) {
      console.error(`A coach can only appear in one coaching duo: "${first.playerId}" + "${second.playerId}"`);
      return null;
    }
    pairedCoachIds.add(first.playerId);
    pairedCoachIds.add(second.playerId);
    return { ...duo, first, second };
  }).filter(Boolean);
}

const duoBooth = ({ player }) => `<a class="booth" href="${playerLink(player)}">${boothHtml(player.id)}
  <span class="booth-name">${esc(player.name)}</span><span class="booth-role">${esc(player.role)}<br />${esc(player.game)}</span></a>`;

const duoHtml = duo => `<article class="box">
  <h2 class="box-title">${esc(duo.name || `${duo.first.player.name} + ${duo.second.player.name}`)}</h2>
  <div class="booths duo">${duoBooth(duo.first)}<span class="plus" aria-hidden="true">+</span>${duoBooth(duo.second)}</div>
  <div class="box-body split">
    <div>
      ${duo.tagline ? `<p><strong>${duo.tagline}</strong></p>` : ""}
      ${duo.description ? `<p>${duo.description}</p>` : ""}
      ${bulletList(duo.features)}
    </div>
    <div class="offer-buy">
      ${duo.price ? `<div class="price">${priceHtml(duo.price, "Coaching duo")}</div>` : ""}
      ${dealHtml("Coaching duo", duo)}
      ${linkButton(duo.ctaUrl || "index.html?service=duo#coaching-intake", duo.ctaLabel || "Book Duo Coaching")}
    </div>
  </div>
</article>`;

// Coaches who aren't part of a duo.
const coachHtml = coach => `<li class="member">
  ${boothHtml(coach.player.id)}
  <div>
    <h3>${flag(coach.player.country)} <a href="${playerLink(coach.player)}">${esc(coach.player.name)}</a></h3>
    <p class="note">${esc(coach.player.role)}, ${esc(coach.player.game)}</p>
    <p>${coach.description}</p>
    ${lines(coach.pricing).map(price => `<p class="deal">${esc(price)}</p>`).join("")}
    ${linkButton(coach.calLink, "Book " + coach.player.name)}
  </div>
</li>`;

function packageHtml(item, page) {
  const format = item.applicationFormat || "Individual coaching";
  const custom = item.ctaUrl || page.packagesContactUrl;
  const label = item.ctaLabel || (custom && page.packagesContactLabel) || (oneTimeCharge({ service: format, price: item.price }) ? "Book now" : "Send a request");
  return `<section class="box offer">
    <h3 class="box-title">${esc(item.name)}${item.featured ? '<span class="tag">Recommended</span>' : ""}</h3>
    <div class="box-body split">
      <div>${item.tagline ? `<p>${item.tagline}</p>` : ""}${bulletList(item.features)}</div>
      <div class="offer-buy">
        <div class="price">${priceHtml(item.price, format)}</div>
        ${dealHtml(format, item)}
        ${linkButton(custom || applicationLink(item, "individual:" + item.name), label)}
      </div>
    </div>
  </section>`;
}

const stars = rating => {
  const count = Math.min(5, parseInt(rating, 10) || 0);
  return count ? `<span class="stars" role="img" aria-label="${count} out of 5">${'<img src="../assets/pixel/i-star.png" alt="" width="16" height="16" />'.repeat(count)}</span>` : "";
};

const testimonialHtml = item => `<article class="thread-post">
  <div class="poster"><strong>${esc(item.name)}</strong>${item.role ? `<p>${esc(item.role)}</p>` : ""}${stars(item.rating)}</div>
  <div class="said"><p>${esc(String(item.quote || "").trim())}</p>
    ${item.pdf ? `<p><a href="${esc(item.pdf)}" target="_blank" rel="noopener" download>View coaching report (PDF)</a></p>` : ""}</div>
</article>`;

async function renderCoachingPage() {
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "coaching")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  const find = id => document.getElementById(id);
  const show = (id, html) => { find(id).hidden = !html; return html; };
  try {
    const [listings, roster] = await Promise.all([loadJson("testimonials"), loadJson("players")]);
    const coaches = resolveCoaches(listings.coaches || [], roster.players || []);
    const duos = validCoachingDuos(roster.coachingDuos, coaches);
    const paired = new Set(duos.flatMap(duo => [duo.first.playerId, duo.second.playerId]));
    find("coaching-duos").innerHTML = duos.map(duoHtml).join("");
    find("coaches-list").innerHTML = show("coaches-section", coaches.filter(coach => !paired.has(coach.playerId)).map(coachHtml).join(""));
    const packages = (listings.packages || []).filter(item => item.enabled !== false);
    find("packages-list").innerHTML = show("packages-section", packages.map(item => packageHtml(item, listings)).join(""));
    find("packages-intro").textContent = listings.packagesIntro || "";
    find("testimonials-list").innerHTML = (listings.testimonials || []).filter(item => item.enabled !== false).map(testimonialHtml).join("") ||
      '<p class="box-body">No testimonials yet.</p>';
  } catch (error) {
    find("testimonials-list").innerHTML = '<p class="box-body">Couldn’t load coaches and testimonials right now.</p>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderCoachingPage);
