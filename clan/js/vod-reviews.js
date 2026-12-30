import { esc, icon, loadJson, longDate } from "./ui.js";

async function renderVodReviews() {
  const list = document.getElementById("vod-reviews-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "vod-reviews")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const { reviews } = await loadJson("vod-reviews");
    list.innerHTML = (reviews || []).filter(review => review.enabled !== false).map(review => `<li>
      ${icon("film")}
      <div><h2><a href="${esc(review.docUrl)}" target="_blank" rel="noopener">${esc(review.title)}</a></h2>
        ${review.subject || review.date ? `<p class="note">${[review.subject, longDate(review.date)].filter(Boolean).map(esc).join(", ")}</p>` : ""}
        ${review.summary ? `<p>${esc(review.summary)}</p>` : ""}
        <p class="note">Opens in Google Docs</p></div>
    </li>`).join("") || "<li>No VOD reviews posted yet.</li>";
  } catch (error) {
    list.innerHTML = "<li>Couldn’t load VOD reviews right now.</li>";
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderVodReviews);
