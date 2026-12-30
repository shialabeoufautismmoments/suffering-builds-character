import { esc, linkButton, lines, loadJson, priceHtml } from "./ui.js";

// A package that starts "5 slots ..." shows five filled seats.
function seatsHtml(features) {
  const slots = Math.min(10, Number(/^(\d+)\s+(?:[\w-]+\s+)?slots?\b/i.exec(lines(features)[0] || "")?.[1]) || 0);
  return slots ? `<div class="seats" role="img" aria-label="${slots} players">${'<img src="../assets/pixel/i-person.png" alt="" width="32" height="32" />'.repeat(slots)}</div>` : "";
}

const planHtml = (item, page) => `<section class="box plan-box">
  <h2 class="box-title">${esc(item.name)}${item.featured ? '<span class="tag">Recommended</span>' : ""}</h2>
  <div class="box-body">
    ${seatsHtml(item.features)}
    <div class="price">${priceHtml(item.price, "Team coaching")}</div>
    ${item.tagline ? `<p><strong>${item.tagline}</strong></p>` : ""}
    ${lines(item.features).length ? `<ul class="ticks">${lines(item.features).map(line => `<li>${line}</li>`).join("")}</ul>` : ""}
    ${linkButton(item.ctaUrl || page.contactUrl, item.ctaLabel || page.contactLabel || "Contact us")}
  </div>
</section>`;

async function renderTeamCoaching() {
  const grid = document.getElementById("team-plans");
  const contact = document.getElementById("team-contact");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "team-coaching")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const page = await loadJson("team-coaching");
    const packages = (page.packages || []).filter(item => item.enabled !== false);
    grid.innerHTML = packages.map(item => planHtml(item, page)).join("") ||
      '<div class="box"><p class="box-body">No team coaching packages listed yet.</p></div>';
    const intro = document.querySelector("[data-page-intro]");
    if (page.tagline && !intro.textContent.trim()) intro.textContent = page.tagline;
    contact.hidden = !page.contactUrl;
    contact.querySelector(".actions").innerHTML = linkButton(page.contactUrl, page.contactLabel || "Contact us for a custom quote", true);
  } catch (error) {
    grid.innerHTML = '<div class="box"><p class="box-body">Couldn’t load team coaching packages right now.</p></div>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderTeamCoaching);
