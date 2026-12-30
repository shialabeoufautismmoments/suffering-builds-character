import { esc, loadJson } from "./ui.js";

const LAMPS = { completed: "open", "in progress": "waitlist" };

async function renderRoadmap() {
  const container = document.getElementById("roadmap-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "roadmap")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const { items } = await loadJson("roadmap");
    container.innerHTML = (items || []).map(item => {
      const status = item.status || "Planned";
      return `<tr>
        <td><h2>${esc(item.title)}</h2>${item.description ? `<p>${item.description}</p>` : ""}</td>
        <td class="nowrap">${esc(item.target || "")}</td>
        <td class="nowrap"><span class="led" data-state="${LAMPS[status.toLowerCase()] || "ask"}"></span> ${esc(status)}</td>
      </tr>`;
    }).join("") || '<tr><td colspan="3">Nothing on the roadmap yet.</td></tr>';
  } catch (error) {
    container.innerHTML = '<tr><td colspan="3">Couldn’t load the roadmap right now.</td></tr>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderRoadmap);
