import { esc, icon, loadJson } from "./ui.js";

const OTHER = "Uncategorized";
const categoryOf = entry => (entry.category || "").trim() || OTHER;

async function renderWikiIndex() {
  const tabs = document.getElementById("wiki-tabs");
  const list = document.getElementById("wiki-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "wiki")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const { entries } = await loadJson("wiki");
    const shown = entries.filter(entry => entry.enabled !== false);
    list.innerHTML = shown.map(entry => `<li data-category="${esc(categoryOf(entry))}">
      ${icon("book")}
      <div><h2><a href="wiki-entry.html?slug=${encodeURIComponent(entry.slug)}">${esc(entry.title)}</a></h2>
        ${entry.category ? `<p class="note">${esc(entry.category.trim())}</p>` : ""}
        ${entry.summary ? `<p>${esc(entry.summary)}</p>` : ""}</div>
    </li>`).join("") || "<li>No wiki entries yet.</li>";

    const categories = [...new Set(shown.map(categoryOf))].sort((a, b) => a === OTHER ? 1 : b === OTHER ? -1 : a.localeCompare(b));
    tabs.hidden = categories.length < 2;
    if (tabs.hidden) return;
    tabs.innerHTML = ["All", ...categories].map((name, index) =>
      `<button type="button" aria-pressed="${!index}" data-category="${index ? esc(name) : ""}">${esc(name)}</button>`).join("");
    tabs.addEventListener("click", event => {
      const chosen = event.target.closest("button");
      if (!chosen) return;
      for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab === chosen));
      for (const row of list.children) row.hidden = Boolean(chosen.dataset.category) && row.dataset.category !== chosen.dataset.category;
    });
  } catch (error) {
    list.innerHTML = "<li>Couldn’t load the wiki right now.</li>";
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderWikiIndex);
