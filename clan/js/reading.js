import { esc, loadJson } from "./ui.js";

// Heuristic only: maps the visitor's browser language setting to an Amazon
// storefront domain. This is NOT true IP-based geolocation — a US visitor
// with their browser set to French, for example, will be routed to
// amazon.fr. True region detection would need a paid geolocation service or
// Amazon's own Associates "OneLink" product (separate signup on Amazon's
// side), neither of which is wired up here.
const AMAZON_REGION_DOMAINS = {
  us: "amazon.com", gb: "amazon.co.uk", ca: "amazon.ca", de: "amazon.de",
  fr: "amazon.fr", it: "amazon.it", es: "amazon.es", jp: "amazon.co.jp",
  in: "amazon.in", au: "amazon.com.au", br: "amazon.com.br", mx: "amazon.com.mx",
  nl: "amazon.nl", se: "amazon.se", pl: "amazon.pl", ae: "amazon.ae",
  sg: "amazon.sg", tr: "amazon.com.tr", sa: "amazon.sa", eg: "amazon.eg",
  be: "amazon.com.be"
};

const AMAZON_LANGUAGE_FALLBACKS = {
  de: "amazon.de", fr: "amazon.fr", it: "amazon.it", es: "amazon.es",
  ja: "amazon.co.jp", pt: "amazon.com.br", nl: "amazon.nl", sv: "amazon.se",
  pl: "amazon.pl", tr: "amazon.com.tr", ar: "amazon.sa"
};

function detectAmazonDomain() {
  const lang = (navigator.language || navigator.userLanguage || "en-US").toLowerCase();
  const parts = lang.split("-");
  const region = parts[1];
  if (region && AMAZON_REGION_DOMAINS[region]) return AMAZON_REGION_DOMAINS[region];
  const base = parts[0];
  return AMAZON_LANGUAGE_FALLBACKS[base] || "amazon.com";
}

function asinFromUrl(url) {
  const match = url.match(/\/(?:dp|gp\/product|ASIN)\/([A-Z0-9]{10})/i);
  return match ? match[1].toUpperCase() : null;
}

function regionalAmazonLink(url) {
  const asin = asinFromUrl(url);
  if (!asin) return url;
  return `https://${detectAmazonDomain()}/dp/${asin}`;
}

const coverHtml = book => book.cover
  ? `<img class="cover" src="${esc(book.cover)}" alt="" loading="lazy" />`
  : `<div class="cover cover-blank" aria-hidden="true">${esc(book.title[0] || "?")}</div>`;

async function renderReading() {
  const list = document.getElementById("book-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "reading")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const { books } = await loadJson("books");
    list.innerHTML = books.filter(book => book.enabled !== false).map(book => `<li class="member">
      ${coverHtml(book)}
      <div>
        <h2>${esc(book.title)}</h2>
        ${book.author ? `<p class="note">${esc(book.author)}</p>` : ""}
        ${book.summary ? `<p>${book.summary}</p>` : ""}
        <div class="actions">
          ${book.notes ? `<a class="hero-button" href="notes.html?slug=${encodeURIComponent(book.slug)}" aria-label="Read our notes on ${esc(book.title)}">Read our notes</a>` : ""}
          ${book.amazonUrl ? `<a class="hero-button hero-button-secondary" href="${esc(regionalAmazonLink(book.amazonUrl))}" target="_blank" rel="noopener" aria-label="Buy on Amazon: ${esc(book.title)}">Buy on Amazon</a>` : ""}
        </div>
      </div>
    </li>`).join("") || '<li class="member"><p>No books posted yet.</p></li>';
    // A cover that has gone missing turns into the book's first letter.
    for (const cover of list.querySelectorAll("img.cover")) {
      cover.addEventListener("error", () => {
        const blank = document.createElement("div");
        blank.className = "cover cover-blank";
        blank.textContent = cover.closest("li").querySelector("h2").textContent[0];
        cover.replaceWith(blank);
      }, { once: true });
    }
  } catch (error) {
    list.innerHTML = '<li class="member"><p>Couldn’t load the reading list right now.</p></li>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderReading);
