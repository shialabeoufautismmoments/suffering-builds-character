import { coachSupportsFocus } from "./coaching-focus.mjs";
import { MAX_SESSIONS } from "./session-count.mjs";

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

const enabled = items => list(items).filter(item => item.enabled !== false);

// The duo or team offer a guide entry takes its price and button from.
function linkedOffers(service, team, roster) {
  const offers = { "Duo Coaching": roster.coachingDuos, "Team Coaching": team.packages }[service.sourceType];
  return list(offers).filter(item => !service.sourceName || item.name === service.sourceName);
}

// An entry linked to an offer that doesn't exist would have no button and no way to book it,
// so it is sold as its own package unless the owner gave it a link.
const isOwnPackage = (service, team, roster) => service.sourceType === "Manual" ||
  (!service.ctaUrl && !linkedOffers(service, team, roster).length);

export function coachingPackages(guide, individual, team, roster) {
  const packages = [];
  const names = new Map(roster.players.map(player => [player.id, player.name]));
  function add(service, id, item, limits = assignments(item)) {
    packages.push({
      service, id, name: item.name, price: item.price?.trim() || "Price on request",
      discounts: sessionDiscounts({ service, price: item.price, discounts: item.discounts }), ...limits,
    });
  }

  for (const item of enabled(guide.services)) {
    if (isOwnPackage(item, team, roster)) add(item.applicationFormat || "Individual coaching", "guide:" + item.id, item);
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
      name: duo.name ? pair + " — " + duo.name : pair, price: duo.price, discounts: duo.discounts,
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

// Discounts for buying several sessions, set in the owner panel. Each step is a better deal than
// the one before it. A flat price is sold once, so it has none.
export function sessionDiscounts({ service, price, discounts }) {
  const charge = oneTimeCharge({ service, price });
  if (!charge?.perSession) return [];
  const steps = [];
  const entered = list(discounts).map(item => ({ sessions: Number(item?.sessions), percentOff: Number(item?.percentOff) }));
  for (const { sessions, percentOff } of entered.sort((a, b) => a.sessions - b.sessions || b.percentOff - a.percentOff)) {
    if (!Number.isInteger(sessions) || sessions < 2 || sessions > MAX_SESSIONS) continue;
    if (!Number.isInteger(percentOff) || percentOff > 90 || percentOff <= (steps.at(-1)?.percentOff || 0)) continue;
    steps.push({ sessions, percentOff, unitAmount: Math.round(charge.unitAmount * (100 - percentOff) / 100) });
  }
  return steps;
}

// What each session costs when buying this many.
export const sessionPrice = ({ unitAmount, discounts }, count) =>
  list(discounts).filter(step => count >= step.sessions).at(-1) || { unitAmount, percentOff: 0 };

export const discountLabel = discounts => list(discounts)
  .map(({ sessions, percentOff }) => `${percentOff}% off ${sessions} or more sessions`).join(" · ");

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
  // Keep an unassigned inquiry available alongside coach-specific offers, and alongside a package sold
  // at one flat price, so nobody has to buy a whole bootcamp to get a single session.
  const isFlat = item => oneTimeCharge(item)?.perSession === false;
  if (service === "Coaching duo" || choices.some(item => !isFlat(item) && (!item.coachIds.length || preferredCoachId))) return choices;
  const name = {
    "Individual coaching": "Custom individual coaching",
    "Monthly development plan": "Monthly development plan",
    "Team coaching": "Custom team coaching",
    "Not sure": "Personalized recommendation",
  }[service];
  return typeof name === "string" ? [...choices, { id: "quote:" + service, name, price: "Price on request" }] : choices;
}

// The entries on the Compare Coaching page, with the coaches and games each one covers.
export function guideServices(guide, team, roster) {
  const names = new Map(list(roster.players).map(player => [player.id, player.name]));
  return enabled(guide.services).map(service => {
    let offer = service;
    let details;
    if (isOwnPackage(service, team, roster)) {
      const format = service.applicationFormat || "Individual coaching";
      const custom = service.ctaUrl && !service.ctaUrl.includes("#coaching-intake");
      details = {
        format: service.format || format,
        ctaLabel: service.ctaLabel || (oneTimeCharge({ service: format, price: service.price }) ? "Book now" : "Send a request"),
        ctaUrl: custom ? service.ctaUrl : applicationLink(service, "guide:" + service.id),
        discounts: sessionDiscounts({ ...service, service: format }),
      };
    } else {
      offer = enabled(linkedOffers(service, team, roster))[0] || service;
      details = {
        price: offer.price || service.price, features: offer.features || service.features,
        ctaLabel: offer.ctaLabel || service.ctaLabel, ctaUrl: offer.ctaUrl || service.ctaUrl,
        discounts: sessionDiscounts({ ...offer, service: service.sourceType === "Duo Coaching" ? "Coaching duo" : "Team coaching" }),
      };
    }
    const isDuo = Boolean(offer.firstCoachId);
    const { games, coachIds } = isDuo
      ? { games: ["Overwatch"], coachIds: [offer.firstCoachId, offer.secondCoachId] } : assignments(offer);
    return { ...service, ...details, games, coaches: coachIds.map(id => names.get(id)).filter(Boolean) };
  });
}

// A package with no game or coach set is open to all of them, so it matches every choice.
export function arrangeServices(services, { game, coach, sort } = {}) {
  const shown = services.filter(service =>
    (!game || !service.games.length || service.games.includes(game)) &&
    (!coach || !service.coaches.length || service.coaches.includes(coach)));
  const order = { coach: ["coaches", "games"], game: ["games", "coaches"] }[sort];
  if (!order) return shown;
  // Packages open to everyone go last.
  const compare = (a, b) => !a || !b ? Number(!a) - Number(!b) : a.localeCompare(b);
  return shown.sort((a, b) => order.reduce((result, key) => result || compare(a[key][0], b[key][0]), 0));
}
