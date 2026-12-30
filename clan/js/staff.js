import { boothHtml, esc, flag, loadJson, playerLink } from "./ui.js";

async function renderStaff() {
  const list = document.getElementById("staff-list");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "staff")) {
    renderPageUnavailable(document.querySelector("main"));
    return;
  }
  try {
    const { players } = await loadJson("players");
    list.innerHTML = players.filter(player => player.isStaff).map(player => `<li class="member">
      ${boothHtml(player.id)}
      <div>
        <h2>${flag(player.country)} <a href="${playerLink(player)}">${esc(player.name)}</a></h2>
        <p class="note">${esc(player.role)}, ${esc(player.game)}</p>
        <p>${player.bio}</p>
      </div>
    </li>`).join("") || '<li class="member"><p>No staff listed yet.</p></li>';
  } catch (error) {
    list.innerHTML = '<li class="member"><p>Couldn’t load the staff list right now.</p></li>';
    console.error(error);
  }
}

document.addEventListener("DOMContentLoaded", renderStaff);
