import { boothSrc, esc, flag, linkButton, lines, loadJson, loadServices, longDate, photoHtml, serviceRow, sessionTable } from "./ui.js";

function youtubeId(url) {
  const match = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,})/);
  return match ? match[1] : null;
}

function videosHtml(text) {
  const urls = lines(text);
  if (!urls.length) return "";
  return `<section class="box"><h2 class="box-title">Videos</h2><div class="box-body">${urls.map(url => {
    const id = youtubeId(url);
    return id
      ? `<div class="video"><iframe src="https://www.youtube.com/embed/${id}" title="YouTube video" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`
      : `<p><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url.replace(/^https?:\/\/(www\.)?/, ""))}</a></p>`;
  }).join("")}</div></section>`;
}

const SOCIALS = { twitch: "Twitch", twitter: "Twitter", pyvno: "Pyvno" };

function profileHtml(player, bookable) {
  const socials = Object.entries(player.socials || {}).filter(([, url]) => url)
    .map(([key, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(SOCIALS[key] || key)}</a>`);
  const facts = [
    ["Role", esc(player.role)], ["Game", esc(player.game)], ["Rank", ["N/A", player.role].includes(player.rank) ? "" : esc(player.rank)],
    ["Joined", esc(longDate(player.joined))], ["Links", socials.join(", ")],
  ].filter(([, value]) => value);
  return `<section class="box"><h2 class="box-title">Profile</h2>
    <div class="box-body profile">
      ${photoHtml(player.name, player.photo)}
      <div>
        <dl class="facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl>
        <p class="bio">${player.bio}</p>
        ${player.id === "psev" && bookable ? linkButton("coaching.html#coaching-focuses", "Choose your coaching focus") : ""}
      </div>
    </div></section>`;
}

async function renderPlayer() {
  const container = document.getElementById("player-detail");
  const heading = document.querySelector("[data-page-heading]");
  const id = new URLSearchParams(window.location.search).get("id");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "roster")) {
    renderPageUnavailable(container);
    return;
  }
  let player;
  try {
    const { players } = await loadJson("players");
    player = players.find(item => item.id === id);
  } catch (error) {
    container.innerHTML = '<div class="box"><p class="box-body">Couldn’t load player data right now.</p></div>';
    console.error(error);
    return;
  }
  if (!player) {
    heading.textContent = "Player not found";
    container.innerHTML = '<div class="box"><p class="box-body">Couldn’t find that player. <a href="roster.html">Back to the roster</a></p></div>';
    document.title = "Player not found — Suffering Builds Character";
    return;
  }
  setMetaTags({ title: `${player.name} — Suffering Builds Character`, image: player.photo || undefined });
  heading.innerHTML = `${esc(player.name)} ${flag(player.country)}`;
  document.querySelector("[data-page-intro]").textContent = `${player.role}, ${player.game}`;
  document.querySelector(".top .room").src = boothSrc(player.id);

  const bookable = !isPageDisabled(site, "coaching");
  container.innerHTML = `${profileHtml(player, bookable)}<div id="player-sessions"></div>${videosHtml(player.youtubeVideos)}`;
  if (!bookable) return;
  try {
    const { services } = await loadServices();
    const rows = services.filter(service => service.coaches.includes(player.name)).map(serviceRow);
    if (rows.length) document.getElementById("player-sessions").innerHTML =
      `<section class="box"><h2 class="box-title">Sessions with ${esc(player.name)}</h2>${sessionTable(rows)}</section>`;
  } catch (error) { /* The profile still works without prices. */ }
}

document.addEventListener("DOMContentLoaded", renderPlayer);
