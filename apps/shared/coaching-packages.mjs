export function coachingPackages(guide, individual, team, roster) {
  const enabled = items => (items || []).filter(item => item.enabled !== false);
  const packages = [];
  function add(service, id, item, limits = {}) {
    packages.push({ service, id, name: item.name, price: item.price?.trim() || "Price on request", ...limits });
  }

  for (const service of enabled(guide.services)) {
    if (service.sourceType !== "Manual" || service.format !== "Individual coaching") continue;
    const params = new URL(service.ctaUrl || "", "https://site.invalid").searchParams;
    add(service.format, "guide:" + service.id, service, {
      game: params.get("game"), focus: params.get("focus"), coach: params.get("coach"),
    });
  }
  for (const item of enabled(individual.packages)) add("Individual coaching", "individual:" + item.name, item);
  for (const item of enabled(team.packages)) add("Team coaching", "team:" + item.name, item);

  const available = new Set(enabled(individual.coaches).map(c => c.playerId));
  const names = new Map(roster.players.map(player => [player.id, player.name]));
  for (const duo of enabled(roster.coachingDuos)) {
    const ids = [duo.firstCoachId, duo.secondCoachId];
    if (ids[0] === ids[1] || !ids.every(id => available.has(id) && names.has(id))) continue;
    ids.forEach(id => available.delete(id));
    const pair = ids.map(id => names.get(id)).join(" + ");
    add("Coaching duo", "duo:" + ids.join("+"), {
      name: duo.name ? pair + " — " + duo.name : pair, price: duo.price,
    }, { game: "Overwatch", focus: "both" });
  }
  return packages;
}

export function matchingPackages(catalog, { service, game, coachingFocus, preferredCoachId }) {
  const choices = catalog.filter(item => item.service === service &&
    (!item.game || item.game === game) &&
    (!item.focus || item.focus === coachingFocus?.toLowerCase()) &&
    (!item.coach || !preferredCoachId || item.coach === preferredCoachId));
  // A package tied to one coach must not be the only choice for someone who hasn't picked that coach.
  if (service === "Coaching duo" || choices.some(item => !item.coach || item.coach === preferredCoachId)) return choices;
  const name = {
    "Individual coaching": "Custom individual coaching",
    "Monthly development plan": "Monthly development plan",
    "Team coaching": "Custom team coaching",
    "Not sure": "Personalized recommendation",
  }[service];
  return typeof name === "string" ? [...choices, { id: "quote:" + service, name, price: "Price on request" }] : choices;
}
