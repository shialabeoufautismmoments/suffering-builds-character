import { coachingPackages } from "../apps/shared/coaching-packages.mjs";

// The published packages and prices, or null if they could not load. Coach HQ uses this too.
export const catalogPromise = Promise.all(["coaching-guide", "testimonials", "team-coaching", "players"].map(async file => {
  const response = await fetch(new URL("../data/" + file + ".json", import.meta.url), { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load packages");
  return response.json();
})).then(data => coachingPackages(...data)).catch(() => null);
