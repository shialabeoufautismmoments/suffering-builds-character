import { boothHtml, esc, flag, loadJson, playerLink } from "./ui.js";

function validDuos(duos, players, coachIds) {
  const byId = new Map(players.map(player => [player.id, player]));
  const paired = new Set();
  return (duos || []).filter(duo => duo.enabled !== false).map(duo => {
    const first = byId.get(duo.firstCoachId);
    const second = byId.get(duo.secondCoachId);
    if (!first || !second || first.id === second.id || !coachIds.has(first.id) || !coachIds.has(second.id)) return null;
    if (paired.has(first.id) || paired.has(second.id)) return null;
    paired.add(first.id);
    paired.add(second.id);
    return { ...duo, first, second };
  }).filter(Boolean);
}

const memberHtml = (player, partner) => `<a class="booth" href="${playerLink(player)}">
  ${boothHtml(player.id)}
  <span class="booth-name">${flag(player.country)}${esc(player.name)}</span>
  <span class="booth-role">${player.id === "psev" ? "Overwatch: mechanics, gamesense or both<br />All other games: mechanics"
    : `${esc(player.role)}<br />${esc(player.game)}`}</span>
  ${partner ? `<span class="booth-role">Coaches as a duo with ${esc(partner.name)}</span>` : ""}
  ${player.rank && player.rank !== "N/A" && player.rank !== player.role ? `<span class="booth-rank">${esc(player.rank)}</span>` : ""}
</a>`;

async function renderRoster() {
  const grid = document.getElementById("roster-grid");
  const duosSection = document.getElementById("member-duos");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "roster")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const [data, listings] = await Promise.all([loadJson("players"), loadJson("testimonials").catch(() => ({ coaches: [] }))]);
    const players = data.players || [];
    const coachIds = new Set((listings.coaches || []).filter(coach => coach.enabled !== false).map(coach => coach.playerId));
    const duos = validDuos(data.coachingDuos, players, coachIds);
    const partners = new Map(duos.flatMap(({ first, second }) => [[first.id, second], [second.id, first]]));
    grid.innerHTML = players.map(player => memberHtml(player, partners.get(player.id))).join("");
    duosSection.hidden = !duos.length;
    duosSection.querySelector("ul").innerHTML = duos.map(({ name, tagline, first, second }) => `<li><span>
      <strong>${esc(name || `${first.name} + ${second.name}`)}</strong><br />
      ${tagline ? `${esc(tagline)} ` : ""}<a href="coaching.html">See the duo</a></span></li>`).join("");
  } catch (error) {
    grid.innerHTML = "<p>Couldn’t load the roster right now.</p>";
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderRoster);
