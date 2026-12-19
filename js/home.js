import { coachingPackages, matchingPackages } from "../apps/shared/coaching-packages.mjs";
import { coachingPreset } from "../apps/shared/coaching-focus.mjs";

function formatDate(iso) {
  return new Date(iso + "T00:00:00").toLocaleDateString(undefined, {
    year: "numeric", month: "long", day: "numeric"
  });
}

const HOME_TILE_DESCRIPTIONS = {
  roster: "Meet the team",
  news: "Announcements & updates",
  staff: "Leadership & staff",
  about: "Our story",
  partners: "Who backs us",
  wiki: "Strategy & reference notes",
  "vod-reviews": "Public VOD breakdowns",
  threads: "Unrolled Twitter/X threads",
  roadmap: "What's coming next",
  coaching: "Get personalized feedback",
  spotlights: "See real player development",
  "how-it-works": "Understand the coaching process",
  "team-coaching": "Build a stronger roster",
  "client-login": "Open your coaching workspace"
};

function quickLinksHtml(site) {
  const priority = ["coaching", "spotlights", "how-it-works", "team-coaching", "roster", "client-login"];
  const navigation = new Map((site?.navigation || []).map(item => [item.id, item]));
  return priority
    .map(id => navigation.get(id))
    .filter(item => item && item.enabled !== false && item.path)
    .map(item => `
      <a class="card-list-item" href="${item.path}">
      <h3>${escapeSiteHtml(item.label)}</h3>
        ${HOME_TILE_DESCRIPTIONS[item.id] ? `<p>${HOME_TILE_DESCRIPTIONS[item.id]}</p>` : ""}
      </a>
    `).join("");
}

function renderHomeProof(spotlightsData) {
  const section = document.getElementById("home-proof-section");
  const grid = document.getElementById("home-proof-grid");
  const publicResults = (spotlightsData.spotlights || []).filter(item => item.enabled !== false && item.consentConfirmed === true);
  const results = publicResults.sort((a, b) => Number(!!b.featured) - Number(!!a.featured)).slice(0, 2);
  section.hidden = !results.length;
  grid.innerHTML = results.map(spotlight => `
    <a class="home-result-card" href="player-spotlight.html?slug=${encodeURIComponent(spotlight.slug)}">
      <div class="home-proof-kicker">PLAYER RESULT</div>
      <div class="home-result-content">
        ${spotlight.photo ? `<img src="${spotlight.photo}" alt="${spotlight.playerName}" />` : ""}
        <div><strong>${spotlight.summary || spotlight.result || spotlight.playerName}</strong><span>${spotlight.playerName} &middot; Read the result &rarr;</span></div>
      </div>
    </a>`).join("");
}

async function renderHomeContent() {
  const [newsData, spotlightsData] = await Promise.all([
    fetch("data/news.json", { cache: "no-store" }).then(res => res.json()).catch(() => ({ news: [] })),
    fetch("data/spotlights.json", { cache: "no-store" }).then(res => res.json()).catch(() => ({ spotlights: [] }))
  ]);

  const newsTeaser = document.getElementById("home-news-teaser");
  const items = [...(newsData.news || [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 2);
  newsTeaser.innerHTML = items.length ? items.map(n => `
    <article class="news-item">
      <div class="news-date">${formatDate(n.date)}</div>
      <h3>${escapeSiteHtml(n.title)}</h3>
      <p>${linkifyPlainText(n.body)}</p>
    </article>
  `).join("") : "<p>No announcements yet.</p>";

  renderHomeProof(spotlightsData);
  for (const image of document.querySelectorAll(".home-result-card img")) {
    const fallback = () => image.remove();
    if (image.complete && !image.naturalWidth) fallback();
    else image.addEventListener('error', fallback, { once: true });
  }
}

const overwatchCatalog = import("../apps/shared/overwatch-catalog.mjs")
  .then(module => module.OVERWATCH_CATALOG)
  .catch(error => {
    console.error("Could not load Overwatch options.", error);
    return null; // Keep the free-text fields available if the catalog fails to load.
  });

const catalogPromise = Promise.all(["coaching-guide", "testimonials", "team-coaching", "players"].map(async file => {
  const response = await fetch("data/" + file + ".json", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load packages");
  return response.json();
})).then(data => coachingPackages(...data)).catch(() => null);

function setupCoachingIntake(site, overwatch, catalog) {
  const form = document.getElementById("coaching-intake-form");
  const status = document.getElementById("coaching-intake-status");
  const button = document.getElementById("coaching-intake-submit");
  const next = document.getElementById("coaching-intake-next");
  const back = document.getElementById("coaching-intake-back");
  const service = document.getElementById("coaching-intake-service");
  const referralBanner = document.getElementById("coaching-referral-banner");
  if (!form) return;

  const params = new URLSearchParams(window.location.search);
  const referralCode = String(params.get("ref") || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 32);
  let referrerHost = "";
  try {
    const referrer = document.referrer ? new URL(document.referrer) : null;
    if (referrer && referrer.origin !== window.location.origin) referrerHost = referrer.host;
  } catch (error) {}
  const attribution = {
    referralCode,
    landingPath: String(params.get("from") || window.location.pathname || "/").startsWith("/") ? String(params.get("from") || window.location.pathname || "/").slice(0, 180) : "/",
    referrerHost,
    utmSource: String(params.get("utm_source") || "").slice(0, 100),
    utmMedium: String(params.get("utm_medium") || "").slice(0, 100),
    utmCampaign: String(params.get("utm_campaign") || "").slice(0, 120),
    utmContent: String(params.get("utm_content") || "").slice(0, 120),
    utmTerm: String(params.get("utm_term") || "").slice(0, 120),
  };
  if (referralCode && referralBanner) {
    referralBanner.hidden = false;
    referralBanner.textContent = `Referral code ${referralCode} applied. If you become a client, the referring player can receive their coaching reward.`;
  }

  const panels = [...form.querySelectorAll("[data-coaching-step]")];
  const stepNumber = document.getElementById("coaching-step-number");
  const stepLabel = document.getElementById("coaching-step-label");
  const progress = document.getElementById("coaching-intake-progress-bar");
  const responseTime = site?.coachingResponseTime || "within 2 business days";
  document.querySelectorAll("[data-response-time]").forEach(element => { element.textContent = responseTime; });
  const labels = {
    name: "Your name", discord: "Your Discord username", game: "A game", rank: "Your current rank",
    packageId: "A coaching package", otherGame: "Your game name", coachingFocus: "A coaching focus",
    role: "Your role or heroes", service: "A coaching format", availability: "Your availability and time zone",
    vodUrl: "A complete VOD or replay URL", goals: "Your coaching goals", consent: "Your agreement to the policies",
  };
  let currentStep = 0;
  form.classList.add("is-enhanced");

  function showStep(index, moveFocus = true) {
    currentStep = Math.max(0, Math.min(index, panels.length - 1));
    panels.forEach((panel, panelIndex) => { panel.hidden = panelIndex !== currentStep; });
    if (stepNumber) stepNumber.textContent = `${currentStep + 1} / ${panels.length}`;
    if (stepLabel) stepLabel.textContent = currentStep ? "Goals" : "Player details";
    if (progress) progress.style.width = `${((currentStep + 1) / panels.length) * 100}%`;
    if (currentStep === 1) {
      document.getElementById("coaching-summary").textContent = [
        selectedGame(), focus.selectedOptions[0].text,
        service.value !== "Not sure" && service.value,
        coach.value && coach.selectedOptions[0].text.split(" · ")[0],
        packagePicker.selectedOptions[0]?.text, packagePrice.textContent
      ].filter(Boolean).join(" · ");
    }
    if (moveFocus) {
      panels[currentStep].querySelector("input, select, textarea")?.focus({ preventScroll: true });
      document.getElementById("coaching-intake").scrollIntoView();
    }
  }

  function validateField(field) {
    const error = document.getElementById(`error-${field.name}`);
    let message = "";
    if (field.validity.valueMissing && field === hero) message = `Select at least one ${active.singular}.`;
    else if (field.validity.valueMissing) message = `${labels[field.name] || "This field"} is required.`;
    else if (field.validity.typeMismatch) message = "Enter a complete link beginning with http:// or https://.";
    else if (!field.validity.valid) message = "Check this field and try again.";
    field.setAttribute("aria-invalid", String(!!message));
    field.classList.toggle("invalid", !!message);
    if (error) error.textContent = message;
    return !message;
  }

  function validatePanel(index, focus = true) {
    const fields = [...panels[index].querySelectorAll("input, select, textarea")];
    const invalid = fields.filter(field => !field.disabled && !validateField(field));
    if (focus) invalid[0]?.focus();
    return !invalid.length;
  }

  const game = document.getElementById("coaching-game");
  const otherGame = form.elements.otherGame;
  const selectedGame = () => otherGame.disabled ? game.value : otherGame.value.trim();
  const coach = form.elements.preferredCoachId;
  const focus = form.elements.coachingFocus;
  const duo = service.querySelector('[value="Coaching duo"]');
  const rank = document.getElementById("coaching-rank");
  const role = document.getElementById("coaching-role");
  const rankPicker = document.getElementById("coaching-rank-picker");
  const hero = document.getElementById("coaching-hero-picker");
  const picks = document.getElementById("coaching-hero-picks");
  const drafts = new Map();
  function register(game, catalog, singular, plural, prompt) {
    drafts.set(game, { catalog, singular, plural, prompt, rank: "", heroes: new Map() });
  }
  if (overwatch) register("Overwatch", overwatch, "hero", "Heroes", "Select a hero");
  if (typeof Deadlock !== "undefined") register("Deadlock", Deadlock, "hero", "Heroes", "Select a hero");
  if (typeof Valorant !== "undefined") register("Valorant", Valorant, "agent", "Agents", "Select an agent");
  if (typeof Apex !== "undefined") register("Apex Legends", Apex, "Legend", "Legends", "Select a Legend");
  let active;
  const heroList = () => [...active.heroes.keys()].join(", ");

  const packagePicker = form.elements.packageId;
  const packagePrice = document.getElementById("package-price");
  window.CoachingPages?.setCatalog(catalog || []);
  let requestedPackage = params.get("package");
  let choices = [];
  function showPrice() {
    const item = choices.find(option => option.id === packagePicker.value);
    packagePrice.textContent = item?.price || "";
    if (item) validateField(packagePicker);
  }
  function syncPackages() {
    const isDuo = service.value === duo.value;
    const ready = Boolean(service.value && selectedGame() && focus.value);
    document.getElementById("package-field").hidden = packagePicker.disabled = !ready;
    document.getElementById("package-label").textContent = isDuo ? "Choose your coaching duo" : "Coaching package";
    const previous = packagePicker.value;
    const coaches = new Map([...coach.options].filter(option => option.value).map(option => [option.value, option.text.split(" · ")[0]]));
    choices = ready && catalog ? matchingPackages(catalog, {
      service: service.value, game: selectedGame(), coachingFocus: focus.value, preferredCoachId: coach.value,
      availableCoachIds: [...coaches.keys()],
    }) : [];
    packagePicker.replaceChildren(new Option(isDuo ? "Select a duo" : "Select a package", ""),
      ...choices.map(item => {
        const names = !coach.value && item.coachIds?.map(id => coaches.get(id)).join(" / ");
        return new Option(names ? item.name + " · " + names : item.name, item.id);
      }));
    packagePicker.value = choices.some(item => item.id === previous) ? previous : "";
    if (requestedPackage && choices.some(item => item.id === requestedPackage)) {
      packagePicker.value = requestedPackage;
      requestedPackage = null;
    }
    packagePicker.removeAttribute("aria-invalid");
    packagePicker.classList.remove("invalid");
    document.getElementById("error-packageId").textContent = "";
    showPrice();
    if (ready && !choices.length) {
      packagePrice.textContent = catalog ? "No duos available. Choose a different format." : "Packages could not load. Refresh the page to try again.";
    }
  }
  packagePicker.addEventListener("change", () => {
    requestedPackage = null;
    const item = choices.find(item => item.id === packagePicker.value);
    if (!coach.value && item?.coachIds?.length === 1) {
      coach.value = item.coachIds[0];
      syncPackages();
    } else showPrice();
  });
  form.addEventListener("coach-options", syncPackages);
  otherGame.addEventListener("input", syncFocus);
  coach.addEventListener("change", syncPackages);

  function syncFocus() {
    const overwatch = game.value === "Overwatch";
    duo.hidden = duo.disabled = !overwatch;
    if (service.value === duo.value && (!overwatch || focus.value !== "Both")) service.value = "";
    window.CoachingPages?.updateStatus();
    syncPackages();
    if (focus.value) validateField(focus);
  }

  function syncGameFields() {
    otherGame.disabled = game.value !== "Other";
    document.getElementById("coaching-other-field").hidden = otherGame.disabled;
    syncFocus();
    if (active) active.rank = rankPicker.value;
    active = drafts.get(game.value);
    if (active) {
      const { catalog } = active;
      rankPicker.replaceChildren(new Option("Select a rank", ""), new Option(catalog.unranked));
      for (const tier of catalog.tiers) {
        const group = document.createElement("optgroup");
        group.label = tier;
        for (const division of catalog.divisions) group.append(new Option(`${tier} ${division}`));
        rankPicker.append(group);
      }
      if (catalog.topRank) rankPicker.append(new Option(catalog.topRank));
      for (const name of catalog.standaloneRanks || []) rankPicker.append(new Option(name));
      rankPicker.value = active.rank;
      hero.replaceChildren(new Option("", ""));
      const groups = new Map();
      for (const { name, displayName, role } of catalog.heroes) {
        if (role && !groups.has(role)) {
          const group = document.createElement("optgroup");
          group.label = role;
          hero.append(group);
          groups.set(role, group);
        }
        (groups.get(role) || hero).append(new Option(displayName || name, name));
      }
      renderHeroPicks();
    } else {
      picks.replaceChildren();
    }
    for (const [text, picker] of [[rank, rankPicker], [role, hero]]) {
      text.hidden = text.disabled = Boolean(active);
      picker.hidden = picker.disabled = !active;
      text.parentElement.querySelector("label").htmlFor = active ? picker.id : text.id;
      for (const control of [text, picker]) {
        control.removeAttribute("aria-invalid");
        control.classList.remove("invalid");
      }
      document.getElementById(`error-${text.name}`).textContent = "";
    }
    picks.hidden = !active;
    document.getElementById("coaching-role-label").textContent = active?.plural || "Role / heroes";
  }

  function renderHeroPicks() {
    const selectedHeroes = active.heroes;
    hero.value = "";
    hero.required = !selectedHeroes.size;
    hero.options[0].textContent = hero.required ? active.prompt : `Add another ${active.singular}`;
    const list = heroList();
    for (const option of hero.options) {
      if (option.value) option.disabled = selectedHeroes.has(option.value) ||
        list.length + 2 + option.value.length > role.maxLength;
    }
    picks.replaceChildren();
    for (const [name, label] of selectedHeroes) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = `${label} ×`;
      remove.setAttribute("aria-label", `Remove ${label}`);
      remove.addEventListener("click", () => {
        selectedHeroes.delete(name);
        renderHeroPicks();
        validateField(hero);
        hero.focus();
      });
      picks.append(remove);
    }
  }

  game.addEventListener("change", syncGameFields);
  focus.addEventListener("change", syncFocus);
  service.addEventListener("change", () => {
    if (service.value === duo.value) {
      focus.value = "Both";
    }
    syncFocus();
  });
  hero.addEventListener("change", () => {
    if (hero.value) active.heroes.set(hero.value, hero.selectedOptions[0].label);
    renderHeroPicks();
  });
  const preset = coachingPreset(params);
  if (preset.game && [...game.options].some(option => option.value === preset.game)) {
    game.value = preset.game;
    validateField(game);
  } else if (preset.game && catalog?.some(item => item.id === requestedPackage && item.games.includes(preset.game))) {
    game.value = "Other";
    otherGame.value = preset.game;
  }
  if (preset.focus) focus.value = preset.focus;
  if (preset.service) service.value = preset.service;
  syncGameFields();

  form.querySelectorAll("input, select, textarea").forEach(field => {
    field.addEventListener("blur", () => validateField(field));
    field.addEventListener("input", () => { if (field.validity.valid) validateField(field); });
    field.addEventListener("change", () => validateField(field));
  });

  next?.addEventListener("click", () => {
    if (validatePanel(0)) showStep(1);
  });
  back?.addEventListener("click", () => showStep(0));

  showStep(0, false);

  form.addEventListener("coach-unavailable", () => {
    syncPackages();
    showStep(0, false);
    status.className = "coaching-intake-status error";
    status.setAttribute("role", "alert");
    status.textContent = "Coach availability changed. Review your coach and coaching focus before continuing.";
    const picker = form.elements.preferredCoachId;
    (picker.disabled ? game : picker).focus();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const invalidStep = panels.findIndex((_, index) => !validatePanel(index, false));
    if (invalidStep !== -1) {
      showStep(invalidStep);
      validatePanel(invalidStep);
      status.className = "coaching-intake-status error";
      status.setAttribute("role", "alert");
      status.textContent = "Check the highlighted fields before sending.";
      return;
    }

    button.disabled = true;
    button.textContent = "Sending…";
    status.className = "coaching-intake-status";
    status.setAttribute("role", "status");
    status.textContent = "Saving your application…";

    try {
      const formData = new FormData(form);
      if (!otherGame.disabled) {
        formData.set("game", selectedGame());
        formData.delete("otherGame");
      }
      if (!hero.disabled) formData.set("role", heroList());
      const payload = Object.fromEntries(formData.entries());
      payload.packagePrice = packagePrice.textContent;
      payload.consent = formData.get("consent") === "on";
      Object.assign(payload, attribution);
      const response = await fetch("/api/coaching-intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const result = await response.json().catch(() => ({}));
      if (result.code === "coach_unavailable") {
        form.elements.preferredCoachId.value = "";
        await window.CoachingPages?.refresh();
        form.dispatchEvent(new Event("coach-unavailable"));
        return;
      }
      if (!response.ok || result.ok !== true) throw new Error(result.error || "Your application could not be sent right now.");
      form.reset();
      active = null;
      for (const draft of drafts.values()) {
        draft.rank = "";
        draft.heroes.clear();
      }
      syncGameFields();
      showStep(0, false);
      status.className = "coaching-intake-status success";
      status.setAttribute("role", "status");
      if (result.bookingUrl) {
        const link = document.createElement("a");
        link.href = result.bookingUrl;
        link.textContent = `Open ${result.bookingCoach}’s calendar`;
        status.replaceChildren("Application received. Taking you to pick a time… ", link);
        status.focus();
        window.location.assign(result.bookingUrl);
        return;
      }
      status.textContent = result.delivered === false
        ? "Your application is saved. We couldn’t confirm the Discord alert, but our coaches can see your application. You don’t need to submit it again."
        : `Application received. The HONE team will usually contact you on Discord ${responseTime}.`;
      status.focus();
    } catch (error) {
      status.className = "coaching-intake-status error";
      status.setAttribute("role", "alert");
      status.textContent = error.message || "Your application could not be sent right now.";
      status.focus();
    } finally {
      button.disabled = false;
      button.textContent = "Send Application";
    }
  });
}

async function renderHome() {
  const { site } = await window.__siteDataPromise;

  if (isPageDisabled(site, "home")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }

  const linksEl = document.getElementById("home-links");
  if (linksEl) linksEl.innerHTML = quickLinksHtml(site);
  setupCoachingIntake(site, await overwatchCatalog, await catalogPromise);
  await renderHomeContent();

  // Player results expand after their data loads. Restore
  // direct links to the form after that reflow so the sticky header does not
  // leave applicants several sections above it.
  if (window.location.hash === "#coaching-intake") {
    requestAnimationFrame(() => document.getElementById("coaching-intake")?.scrollIntoView());
  }
}

document.addEventListener("DOMContentLoaded", renderHome);
