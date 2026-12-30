import { linkButton, loadJson } from "./ui.js";

async function renderHowItWorks() {
  const list = document.getElementById("steps-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "how-it-works")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const page = await loadJson("how-it-works");
    list.innerHTML = (page.steps || []).filter(step => step.enabled !== false).map((step, index) => `<li>
      <span class="keycap" aria-hidden="true">${step.icon || index + 1}</span>
      <div><h2>${step.title}</h2><p>${step.description}</p></div>
    </li>`).join("") || "<li>The coaching process isn’t listed yet.</li>";
    document.getElementById("steps-cta").innerHTML = linkButton(page.closingUrl, page.closingLabel || "Get started");
  } catch (error) {
    list.innerHTML = "<li>Couldn’t load this page right now.</li>";
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderHowItWorks);
