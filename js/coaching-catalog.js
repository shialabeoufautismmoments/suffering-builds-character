import { coachingPackages } from "../apps/shared/coaching-packages.mjs";

// The published packages and prices, or null if they could not load.
export const catalogPromise = Promise.all(["coaching-guide", "testimonials", "team-coaching", "players"].map(async file => {
  const response = await fetch("data/" + file + ".json", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load packages");
  return response.json();
})).then(data => coachingPackages(...data)).catch(() => null);
