import { setupBookingForm } from "../../js/booking-form.js";
import { renderHomeBlocks } from "./home-blocks.js";

async function renderHome() {
  const { site } = await window.__siteDataPromise;

  if (isPageDisabled(site, "home")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }

  await setupBookingForm(site, { bookButtons: true, onlyDuo: true });
  await renderHomeBlocks(site);

  // The boxes above the form grow as their data loads. Restore
  // direct links to the form after that reflow so applicants don't
  // end up several sections above it.
  if (window.location.hash === "#coaching-intake") {
    requestAnimationFrame(() => document.getElementById("coaching-intake")?.scrollIntoView());
  }
}

document.addEventListener("DOMContentLoaded", renderHome);
