import { esc, loadJson, longDate } from "./ui.js";

async function renderNews() {
  const list = document.getElementById("news-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "news")) {
    renderPageUnavailable(list);
    return;
  }
  try {
    const { news } = await loadJson("news");
    list.innerHTML = [...news].sort((a, b) => b.date.localeCompare(a.date)).map(item => `<article class="box">
      <h2 class="box-title">${esc(item.title)}</h2>
      <div class="box-body prose"><p class="note">Posted ${esc(longDate(item.date))}</p><p>${linkifyPlainText(item.body)}</p></div>
    </article>`).join("") || '<div class="box"><p class="box-body">No announcements yet.</p></div>';
  } catch (error) {
    list.innerHTML = '<div class="box"><p class="box-body">Couldn’t load news right now.</p></div>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderNews);
