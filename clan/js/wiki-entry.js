import { esc, loadJson, markdown } from "./ui.js";

const missing = (container, message) => {
  container.innerHTML = `<div class="box"><p class="box-body">${message} <a href="wiki.html">Back to the wiki</a></p></div>`;
};

async function renderWikiEntry() {
  const slug = new URLSearchParams(window.location.search).get("slug");
  const container = document.getElementById("wiki-entry-content");
  const heading = document.querySelector("[data-page-heading]");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "wiki")) {
    renderPageUnavailable(container);
    return;
  }
  let entry;
  try {
    const { entries } = await loadJson("wiki");
    entry = entries.find(item => item.slug === slug);
  } catch (error) {
    missing(container, "Couldn’t load this entry right now.");
    console.error(error);
    return;
  }
  if (!entry || entry.enabled === false) {
    heading.textContent = "Entry not found";
    missing(container, "That wiki entry doesn’t exist.");
    document.title = "Entry Not Found — Suffering Builds Character";
    return;
  }

  setMetaTags({ title: `${entry.title} — Suffering Builds Character` });
  heading.textContent = entry.title;
  container.innerHTML = `<article class="box"><h2 class="box-title">${esc(entry.category || "Wiki")}</h2><div class="box-body prose">${markdown(entry.body)}</div></article>
    ${entry.pdf ? `<section class="box"><h2 class="box-title">Attachment</h2><div class="box-body">
      <iframe class="pdf" src="${esc(entry.pdf)}" title="PDF attachment"></iframe>
      <p><a href="${esc(entry.pdf)}" target="_blank" rel="noopener" download>Download the PDF</a></p></div></section>` : ""}`;
}

document.addEventListener("DOMContentLoaded", renderWikiEntry);
