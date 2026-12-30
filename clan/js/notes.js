import { loadJson, markdown } from "./ui.js";

async function renderNotes() {
  const slug = new URLSearchParams(window.location.search).get("slug");
  const container = document.getElementById("notes-content");
  const heading = document.querySelector("[data-page-heading]");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "reading")) {
    renderPageUnavailable(container);
    return;
  }
  const missing = message => {
    container.innerHTML = `<div class="box"><p class="box-body">${message} <a href="reading.html">Back to the reading list</a></p></div>`;
  };
  let book;
  try {
    const { books } = await loadJson("books");
    book = books.find(item => item.slug === slug);
  } catch (error) {
    missing("Couldn’t load these notes right now.");
    console.error(error);
    return;
  }
  if (!book || book.enabled === false || !book.notes) {
    heading.textContent = "Notes not found";
    missing("Those notes don’t exist.");
    document.title = "Notes Not Found — Suffering Builds Character";
    return;
  }

  setMetaTags({ title: `Notes: ${book.title} — Suffering Builds Character` });
  heading.textContent = book.title;
  document.querySelector("[data-page-intro]").textContent = book.author ? `Our notes on the book by ${book.author}` : "Our notes on the book";
  // Notes are often typed as nested lists, so they go through the same formatter as the wiki.
  container.innerHTML = `<article class="box"><h2 class="box-title">Notes</h2><div class="box-body prose">${markdown(book.notes)}</div></article>`;
}

document.addEventListener("DOMContentLoaded", renderNotes);
