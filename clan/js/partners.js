import { esc, loadJson, photoHtml } from "./ui.js";

async function renderPartners() {
  const list = document.getElementById("partners-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "partners")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const { partners } = await loadJson("partners");
    list.innerHTML = (partners || []).filter(item => item.enabled !== false).map(item => `<li class="member">
      ${photoHtml(item.name, item.logo)}
      <div>
        <h2>${item.url ? `<a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.name)}</a>` : esc(item.name)}</h2>
        ${item.description ? `<p>${item.description}</p>` : ""}
      </div>
    </li>`).join("") || '<li class="member"><p>No partners listed yet.</p></li>';
  } catch (error) {
    list.innerHTML = '<li class="member"><p>Couldn’t load partners right now.</p></li>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderPartners);
