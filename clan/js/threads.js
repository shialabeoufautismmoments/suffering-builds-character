import { esc, icon, lines, loadJson } from "./ui.js";

async function renderThreadsIndex() {
  const list = document.getElementById("threads-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "threads")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const { threads } = await loadJson("threads");
    list.innerHTML = threads.filter(thread => thread.enabled !== false).map(thread => {
      const count = lines(thread.tweetUrls).length;
      return `<li>${icon("spool")}
        <div><h2><a href="thread.html?slug=${encodeURIComponent(thread.slug)}">${esc(thread.title)}</a></h2>
          <p class="note">${count} tweet${count === 1 ? "" : "s"}</p></div></li>`;
    }).join("") || "<li>No threads posted yet.</li>";
  } catch (error) {
    list.innerHTML = "<li>Couldn’t load threads right now.</li>";
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderThreadsIndex);
