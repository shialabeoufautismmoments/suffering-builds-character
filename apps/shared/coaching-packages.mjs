import { coachSupportsFocus } from "./coaching-focus.mjs";

const list = values => Array.isArray(values) ? values : [];
const normalize = value => (value || "").trim().toLowerCase();
const formats = { "Individual coaching": "individual", "Monthly development plan": "monthly", "Team coaching": "team" };

function assignments(item) {
  const extra = (item.additionalGames || "").split(",").map(value => value.trim()).filter(Boolean);
  return {
    games: [...list(item.games), ...extra],
    focuses: list(item.focuses),
    coachIds: list(item.coachIds),
  };
}

export function applicationLink(item, id) {
  const { games, focuses, coachIds } = assignments(item);
  const params = new URLSearchParams({ service: formats[item.applicationFormat] || "individual", package: id });
  if (games.length === 1) params.set("game", games[0]);
  if (focuses.length === 1) params.set("focus", normalize(focuses[0]));
  if (coachIds.length === 1) params.set("coach", coachIds[0]);
  return "index.html?" + params + "#coaching-intake";
}

export function coachingPackages(guide, individual, team, roster) {
  const enabled = items => list(items).filter(item => item.enabled !== false);
  const packages = [];
  const names = new Map(roster.players.map(player => [player.id, player.name]));
  function add(service, id, item, limits = assignments(item)) {
    packages.push({ service, id, name: item.name, price: item.price?.trim() || "Price on request", ...limits });
  }

  for (const item of enabled(guide.services)) {
    if (item.sourceType === "Manual") add(item.applicationFormat || "Individual coaching", "guide:" + item.id, item);
  }
  for (const item of enabled(individual.packages)) {
    add(item.applicationFormat || "Individual coaching", "individual:" + item.name, item);
  }
  for (const item of enabled(team.packages)) add("Team coaching", "team:" + item.name, item);

  const available = new Set(enabled(individual.coaches).map(c => c.playerId));
  for (const duo of enabled(roster.coachingDuos)) {
    const ids = [duo.firstCoachId, duo.secondCoachId];
    if (ids[0] === ids[1] || !ids.every(id => available.has(id) && names.has(id))) continue;
    ids.forEach(id => available.delete(id));
    const pair = ids.map(id => names.get(id)).join(" + ");
    add("Coaching duo", "duo:" + ids.join("+"), {
      name: duo.name ? pair + " — " + duo.name : pair, price: duo.price,
    }, { games: ["Overwatch"], focuses: ["Both"], coachIds: [] });
  }
  return packages;
}

// Prices are free text from the owner panel. Only charge online when the text is an exact
// one-time USD price, such as "$20 USD" or "$25 USD/Session (2 Session Minimum)".
export function oneTimeCharge({ service, price }) {
  if (!["Individual coaching", "Coaching duo"].includes(service)) return null;
  const match = /^\$(\d{1,4})(?:\.(\d{2}))? USD(\/session(?: \((\d{1,2}) session minimum\))?)?$/i.exec((price || "").trim());
  if (!match) return null;
  const unitAmount = Number(match[1]) * 100 + Number(match[2] || 0);
  const minimum = Number(match[4] || 1);
  return unitAmount >= 100 && minimum >= 1 ? { unitAmount, minimum, perSession: Boolean(match[3]) } : null;
}

// Whether a player chooses a number of sessions. A flat price, a monthly plan and a team package don't count them.
export function countsSessions({ service, price }) {
  if (!["Individual coaching", "Coaching duo"].includes(service)) return false;
  const charge = oneTimeCharge({ service, price });
  return !charge || charge.perSession;
}

export function matchingPackages(catalog, { service, game, coachingFocus, preferredCoachId, availableCoachIds }) {
  const choices = [];
  for (const item of catalog) {
    if (item.service !== service) continue;
    if (item.games.length && !item.games.some(name => normalize(name) === normalize(game))) continue;
    if (item.focuses.length && !item.focuses.includes(coachingFocus)) continue;
    const coachIds = item.coachIds.filter(id => coachSupportsFocus(id, game, coachingFocus) &&
      (!availableCoachIds || availableCoachIds.includes(id)));
    if (item.coachIds.length && (!coachIds.length || (preferredCoachId && !coachIds.includes(preferredCoachId)))) continue;
    choices.push({ ...item, coachIds });
  }
  // Keep an unassigned inquiry available alongside coach-specific offers.
  if (service === "Coaching duo" || choices.some(item => !item.coachIds.length || preferredCoachId)) return choices;
  const name = {
    "Individual coaching": "Custom individual coaching",
    "Monthly development plan": "Monthly development plan",
    "Team coaching": "Custom team coaching",
    "Not sure": "Personalized recommendation",
  }[service];
  return typeof name === "string" ? [...choices, { id: "quote:" + service, name, price: "Price on request" }] : choices;
}
