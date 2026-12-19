export const COACHING_FOCUSES = ["Mechanics", "Gamesense", "Both"];

export function coachSupportsFocus(coachId, game, focus) {
  return coachId !== "psev" || game === "Overwatch" || focus === "Mechanics";
}

export function canPreferCoach(openings, coachId, game, focus) {
  if (!game || !coachSupportsFocus(coachId, game, focus)) return false;
  const listed = openings.games.find(name => name.toLowerCase() === game.toLowerCase());
  // Outside the HQ game list, a mechanics request is a preference, not a published opening.
  if (!listed) return coachId === "psev" && focus === "Mechanics";
  return openings.entries.some(entry =>
    entry.game === listed && entry.coach === coachId && entry.status === "open");
}

export function coachingPreset(params) {
  const game = params.get("game") || "";
  const focus = COACHING_FOCUSES.find(value => value.toLowerCase() === params.get("focus")) || "";
  const format = params.get("service");
  if (format === "duo" && (!focus || focus === "Both") && (!game || game === "Overwatch")) {
    return { game: "Overwatch", focus: "Both", service: "Coaching duo" };
  }
  return { game, focus, service: format === "individual" ? "Individual coaching" : "" };
}
