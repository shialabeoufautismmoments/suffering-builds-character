export const COACHING_FOCUSES = ["Mechanics", "Gamesense", "Both"];

// Another coach's published opening allows an inquiry about their own game.
export function canRequestGamesense(game, preferredCoachId) {
  return game === "Overwatch" || Boolean(preferredCoachId && preferredCoachId !== "psev");
}

export function coachingPreset(params) {
  let game = params.get("game") || "";
  let focus = COACHING_FOCUSES.find(value => value.toLowerCase() === params.get("focus")) || "";
  const format = params.get("service");
  if (format === "duo" && (!focus || focus === "Both") && (!game || game === "Overwatch")) {
    return { game: "Overwatch", focus: "Both", service: "Coaching duo" };
  }
  if (focus && focus !== "Mechanics") {
    game ||= "Overwatch";
    if (game !== "Overwatch") focus = "";
  }
  return { game, focus, service: format === "individual" ? "Individual coaching" : "" };
}
