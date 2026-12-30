import { arrangeServices, discountLabel, guideServices, oneTimeCharge } from "../../apps/shared/coaching-packages.mjs";

// Pieces that several pages share: flags, booths, photos, lamps and the table of sessions.
export const esc = value => escapeSiteHtml(value);

// Long text from the owner panel's markdown fields. The panel's editor can leave a stray backslash at the start
// of a line. If the formatter doesn't load, the text still reads as paragraphs.
export function markdown(text) {
  const clean = String(text || "").replace(/^\\[ \t]+/gm, "");
  if (typeof marked !== "undefined") return marked.parse(clean);
  return clean.split(/\n\s*\n/).filter(part => part.trim()).map(part => `<p>${part.trim()}</p>`).join("");
}

export const loadJson = file => fetch("../data/" + file + ".json", { cache: "no-store" }).then(response => {
  if (!response.ok) throw new Error("Could not load data/" + file + ".json");
  return response.json();
});

export const longDate = iso => iso ? new Date(iso + "T00:00:00").toLocaleDateString(undefined, {
  year: "numeric", month: "long", day: "numeric"
}) : "";

export const lines = text => String(text || "").split("\n").map(line => line.trim()).filter(Boolean);

// assets/pixel/flags.png holds one 22 by 14 flag per country code, 16 to a row, in this order.
const FLAGS = "adaeafagaialamaoaqarasatauawaxazbabbbdbebfbgbhbibjblbmbnbobqbrbsbtbvbwbybzcacccdcfcgchcickclcmcncocpcrcucvcwcxcyczdedgdjdkdmdodzeceeegehereseteufifjfkfmfofrgagbgdgegfggghgiglgmgngpgqgrgsgtgugwgyhkhmhnhrhthuicidieiliminioiqirisitjejmjojpkekgkhkikmknkpkrkwkykzlalblclilklrlsltlulvlymamcmdmemfmgmhmkmlmmmnmompmqmrmsmtmumvmwmxmymznancnenfngninlnonpnrnunzompapcpepfpgphpkplpmpnprpsptpwpyqarerorsrurwsasbscsdsesgshsisjskslsmsnsosrssstsvsxsysztctdtftgthtjtktltmtntotrtttvtwtzuaugumunusuyuzvavcvevgvivnvuwfwsxkxxyeytzazmzw";

export function flag(country) {
  const code = String(country || "").trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) return "";
  let name = code.toUpperCase();
  try { name = new Intl.DisplayNames(["en"], { type: "region" }).of(name) || name; } catch (error) {}
  let spot = 0;
  while (spot < FLAGS.length && FLAGS.slice(spot, spot + 2) !== code) spot += 2;
  if (spot >= FLAGS.length) return `<span class="flag-code">${esc(name)}</span>`;
  const x = (spot / 2) % 16 * -22;
  const y = Math.floor(spot / 32) * -14;
  return `<span class="flag" role="img" aria-label="${esc(name)}" title="${esc(name)}" style="background-position:${x}px ${y}px"></span>`;
}

// Everyone on the team has a drawn booth. Anyone who joins later gets the spare one until theirs is drawn.
const BOOTHS = ["psev", "ash", "effort", "santana", "gweria", "quam", "jubby"];
export const boothSrc = id => `../assets/pixel/booth-${BOOTHS.includes(id) ? id : "spare"}.png`;
export const boothHtml = id => `<img class="room" src="${boothSrc(id)}" alt="" width="280" height="256" />`;

export const icon = name => `<img class="icon" src="../assets/pixel/i-${name}.png" alt="" width="32" height="32" />`;

const initials = name => String(name || "?").replace(/"[^"]*"/g, "").trim().split(/\s+/).map(word => word[0]).join("").slice(0, 2).toUpperCase();

// A linked photo can expire. js/site.js swaps a broken one for initials.
export const photoHtml = (name, photo) => photo
  ? `<img class="player-avatar" src="${esc(photo)}" alt="${esc(name)}" loading="lazy" />`
  : `<div class="player-avatar avatar-initials">${esc(initials(name))}</div>`;

export const playerLink = player => `player.html?id=${encodeURIComponent(player.id)}`;

const priceNote = text => text ? ` <small>${esc(text)}</small>` : "";

// Splits a price such as "$25 USD/Session (2 Session Minimum)" into the amount and what it covers.
export function priceHtml(price, service = "Individual coaching") {
  const charge = oneTimeCharge({ service, price });
  if (!charge) {
    const monthly = /^(\$[\d,.]+) USD\/week \((\$[\d,.]+) USD\/mo\)$/i.exec(String(price || "").trim());
    if (monthly) return `<strong>${monthly[2]}</strong>${priceNote("USD a month")}${priceNote(`${monthly[1]} a week`)}`;
    return `<strong>${esc(price || "Ask")}</strong>`;
  }
  const amount = "$" + (charge.unitAmount / 100).toFixed(charge.unitAmount % 100 ? 2 : 0);
  return `<strong>${amount}</strong>${priceNote(charge.perSession ? "USD a session" : "USD in total")}${priceNote(charge.minimum > 1 && `${charge.minimum} session minimum`)}`;
}

export const serviceFormat = service => service.sourceType === "Duo Coaching" ? "Coaching duo"
  : service.sourceType === "Team Coaching" ? "Team coaching" : service.applicationFormat || "Individual coaching";

const GAME_ICONS = { Deadlock: "lane", Valorant: "corner", "Apex Legends": "spray" };

export function serviceIcon(service) {
  const format = serviceFormat(service);
  if (format === "Team coaching") return "team";
  if (format === "Coaching duo") return "duo";
  if (oneTimeCharge({ service: format, price: service.price })?.perSession === false) return "camp";
  if (/\btank\b/i.test(service.name)) return "tank";
  if (service.games?.length === 1 && GAME_ICONS[service.games[0]]) return GAME_ICONS[service.games[0]];
  return { Mechanics: "aim", Gamesense: "map" }[service.focuses?.length === 1 ? service.focuses[0] : ""] || "both";
}

// Everything on the Compare Coaching page, with the coaches, games and links worked out.
export async function loadServices() {
  const [guide, roster, team] = await Promise.all([loadJson("coaching-guide"), loadJson("players"), loadJson("team-coaching")]);
  return { guide, roster, team, services: guideServices(guide, team, roster) };
}

export { arrangeServices, discountLabel };

export const isBookable = service => Boolean(oneTimeCharge({ service: serviceFormat(service), price: service.price }));

export function sessionRow({ name, about, price, format, discounts, href, picture, bookable }) {
  const deal = discountLabel(discounts);
  return `<tr>
    <td><div class="session">${icon(picture)}<div>
      <strong>${esc(name)}</strong>
      ${about ? `<p>${esc(about)}</p>` : ""}
      ${deal ? `<p class="deal">${esc(deal)}</p>` : ""}
    </div></div></td>
    <td class="price">${priceHtml(price, format)}</td>
    <td class="act">${href ? `<a class="hero-button" href="${esc(href)}" aria-label="${bookable ? "Book" : "Ask about"} ${esc(name)}">${bookable ? "Book" : "Ask"}</a>` : ""}</td>
  </tr>`;
}

// A package sold at one flat price also says how long it runs.
const aboutService = service => {
  const flat = oneTimeCharge({ service: serviceFormat(service), price: service.price })?.perSession === false;
  return [flat && service.format, service.support || service.bestFor].filter(Boolean).join(". ");
};

export const serviceRow = service => sessionRow({
  name: service.name, about: aboutService(service), price: service.price, format: serviceFormat(service),
  discounts: service.discounts, href: service.ctaUrl, picture: serviceIcon(service), bookable: isBookable(service),
});

export const sessionTable = rows => `<table class="table sessions">
  <thead><tr><th scope="col">Session</th><th scope="col">Price</th><th scope="col"><span class="sr-only">Book</span></th></tr></thead>
  <tbody>${rows.join("")}</tbody>
</table>`;

// The empty game clears whatever an earlier Book button filled in.
export const askRow = (name, about, href = "index.html?game=#coaching-intake") =>
  sessionRow({ name, about, price: "", href, picture: "ask", bookable: false });

// Player results that may be shown in public.
export const publicResults = data => (data.spotlights || [])
  .filter(item => item.enabled !== false && item.consentConfirmed === true)
  .sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || String(b.publishedDate || "").localeCompare(String(a.publishedDate || "")));

export const resultLink = item => `player-spotlight.html?slug=${encodeURIComponent(item.slug)}`;

export function linkButton(href, label, secondary = false) {
  if (!href) return "";
  const away = /^https?:/i.test(href);
  return `<a class="hero-button${secondary ? " hero-button-secondary" : ""}" href="${esc(href)}"${away ? ' target="_blank" rel="noopener"' : ""}>${esc(label)}</a>`;
}
