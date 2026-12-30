import { esc, flag, loadJson, loadServices, playerLink, serviceRow, sessionTable } from "./ui.js";
import { GAME_PAGES, OPENING_LABELS, refreshOpenings, showOpenings } from "./openings.js";

// The boxes down the side of every page. <aside id="side" data-blocks="..."> can pick its own.
const box = (title, body, extra = "") => `<section class="box"${extra}><h2 class="box-title">${esc(title)}</h2>${body}</section>`;

const LEGAL = [["Privacy Policy", "privacy.html"], ["Terms", "terms.html"], ["Cancellation & Refunds", "refund-policy.html"]];

function menuList(title, items, here) {
  return box(title, `<ul class="rows menu">${items.map(([label, path]) =>
    `<li><a href="${esc(path)}"${path === here ? ' aria-current="page"' : ""}>${esc(label)}</a></li>`).join("")}</ul>`);
}

// The other pages in the same part of the menu.
function menu(site) {
  const here = currentFile();
  if (LEGAL.some(([, path]) => path === here)) return menuList("The small print", LEGAL, here);
  const items = (site?.navigation || []).filter(item => item.enabled !== false);
  const page = items.find(item => item.path === here);
  if (!page) return "";
  const top = page.parents ? items.find(item => item.id === page.parents.split(",")[0].trim()) : page;
  if (!top || top.id === "home") return "";
  const inside = items.filter(item => item.parents && item.parents.split(",").map(id => id.trim()).includes(top.id));
  if (!inside.length) return "";
  return menuList(top.label, [...(top.path ? [top] : []), ...inside].map(item => [item.label, item.path]), here);
}

const clients = () => box("Taking clients", `<ul class="rows lamps">${Object.entries(GAME_PAGES).map(([game, path]) =>
  `<li><a href="${path}">${esc(game)}</a><span class="opening" data-availability="${esc(game)}">${OPENING_LABELS.ask}</span></li>`).join("")}</ul>`);

async function staff() {
  const { players } = await loadJson("players");
  return box("Staff", `<ul class="rows">${players.filter(player => player.isStaff).map(player =>
    `<li>${flag(player.country)}<span><a href="${playerLink(player)}">${esc(player.name)}</a>, ${esc(player.role)}</span></li>`).join("")}</ul>`);
}

async function wiki(site) {
  if (isPageDisabled(site, "wiki")) return "";
  const { entries } = await loadJson("wiki");
  const shown = entries.filter(entry => entry.enabled !== false).slice(0, 4);
  return shown.length ? box("From the wiki", `<ul class="rows menu">${shown.map(entry =>
    `<li><a href="wiki-entry.html?slug=${encodeURIComponent(entry.slug)}">${esc(entry.title)}</a></li>`).join("")}</ul>`) : "";
}

// Discord's own widget data. If it can't be read here, its ready-made widget goes in instead.
async function online(site) {
  if (!site?.discordServerId) return "";
  const id = encodeURIComponent(site.discordServerId);
  try {
    // Never from the browser's cache: Discord's own widget may have left a copy there that this page isn't allowed to read.
    const response = await fetch(`https://discord.com/api/v10/guilds/${id}/widget.json`, { cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error();
    const { presence_count: count, members = [], instant_invite: invite } = await response.json();
    const names = members.slice(0, 8).map(member =>
      `<li><span class="led" data-state="${member.status === "online" ? "open" : "waitlist"}"></span>${esc(member.username)}</li>`).join("");
    return box("Who’s online", `<div class="box-body"><p><strong>${Number(count) || 0}</strong> in our Discord right now.</p></div>
      ${names ? `<ul class="rows online">${names}</ul>` : ""}
      ${invite ? `<div class="box-body"><a class="hero-button" href="${esc(invite)}" target="_blank" rel="noopener">Join them</a></div>` : ""}`);
  } catch (error) {
    return box("Who’s online", `<iframe class="discord" title="Who’s online in our Discord" loading="lazy" src="https://discord.com/widget?id=${id}&theme=light" sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts"></iframe>`);
  }
}

const badge = (look, href, first, second) =>
  `<a class="badge badge-${look}" href="${esc(href)}"${/^https?:/i.test(href) ? ' target="_blank" rel="noopener"' : ""}>${esc(first)}<br />${esc(second)}</a>`;

async function links(site, everything) {
  const discord = (site?.navigation || []).find(item => /\bdiscord\.(gg|com)\b/i.test(item.path) && item.enabled !== false);
  const badges = [];
  if (discord) badges.push(badge("discord", discord.path, "Join us on", "Discord"));
  for (const social of site?.socials || []) badges.push(badge("social", social.url, "Follow on", social.label));
  if (everything) {
    const [{ players }, { partners }] = await Promise.all([loadJson("players"), loadJson("partners")]);
    for (const player of players) {
      const channel = /https?:\/\/(?:www\.)?youtube\.com\/(?:@|channel\/|c\/)\S+/i.exec(player.youtubeVideos || "");
      if (channel) badges.push(badge("video", channel[0], player.name + " on", "YouTube"));
    }
    const partner = (partners || []).find(item => item.enabled !== false);
    if (partner && !isPageDisabled(site, "partners")) badges.push(badge("partner", "partners.html", "Partner:", partner.name.replace(/^project\s+/i, "")));
  }
  return badges.length ? `<nav class="badges" aria-label="Find us elsewhere">${badges.join("")}</nav>` : "";
}

const BLOCKS = { menu, clients, staff, wiki, online, links: site => links(site, false), "all-links": site => links(site, true) };

// <div data-sessions> puts the sessions on offer at the end of a page.
async function endWithSessions(slot, site) {
  if (isPageDisabled(site, "coaching")) return;
  const { services } = await loadServices();
  if (services.length) slot.innerHTML = box("Sessions you can book now", sessionTable(services.map(serviceRow)));
}

document.addEventListener("DOMContentLoaded", async () => {
  const side = document.getElementById("side");
  if (!side) return;
  const { site } = await window.__siteDataPromise;
  const slot = document.querySelector("[data-sessions]");
  if (slot) endWithSessions(slot, site).catch(console.error);
  const slots = (side.dataset.blocks || "menu clients online links").split(" ").map(name => {
    const slot = document.createElement("div");
    slot.dataset.block = name;
    side.append(slot);
    return [name, slot];
  });
  refreshOpenings();
  for (const [name, slot] of slots) {
    Promise.resolve().then(() => BLOCKS[name](site)).then(html => {
      if (html) slot.innerHTML = html;
      else slot.remove();
      if (name === "clients") showOpenings();
    }).catch(error => {
      console.error(error);
      slot.remove();
    });
  }
});
