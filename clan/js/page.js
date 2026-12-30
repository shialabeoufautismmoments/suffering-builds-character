import { esc, loadJson } from "./ui.js";

async function renderCustomPage() {
  const slug = new URLSearchParams(window.location.search).get("slug");
  const container = document.getElementById("custom-page-content");
  const heading = document.querySelector("[data-page-heading]");
  const missing = message => {
    heading.textContent = "Page not found";
    container.innerHTML = `<div class="box"><p class="box-body">${message} <a href="index.html">Back to the homepage</a></p></div>`;
    document.title = "Page Not Found — Suffering Builds Character";
  };
  let page;
  try {
    const { pages } = await loadJson("pages");
    page = pages.find(item => item.slug === slug);
  } catch (error) {
    missing("Couldn’t load this page right now.");
    console.error(error);
    return;
  }
  if (!page) return missing("That page doesn’t exist.");
  if (page.enabled === false) return missing("This page isn’t available right now.");

  setMetaTags({ title: `${page.heading} — Suffering Builds Character` });
  heading.textContent = page.heading;
  const body = (page.body || "").split(/\n\s*\n/).filter(text => text.trim()).map(text => `<p>${text.trim()}</p>`).join("");
  container.innerHTML = `<article class="box"><h2 class="box-title">${esc(page.label || page.heading)}</h2><div class="box-body prose">${body}</div></article>
    ${page.pdf ? `<section class="box"><h2 class="box-title">Attachment</h2><div class="box-body">
      <iframe class="pdf" src="${esc(page.pdf)}" title="PDF attachment"></iframe>
      <p><a href="${esc(page.pdf)}" target="_blank" rel="noopener" download>Download the PDF</a></p></div></section>` : ""}`;
}

document.addEventListener("DOMContentLoaded", renderCustomPage);
