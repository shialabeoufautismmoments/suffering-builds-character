import { coachingPackages } from "../../apps/shared/coaching-packages.mjs";
import guide from "../../data/coaching-guide.json" with { type: "json" };
import individual from "../../data/testimonials.json" with { type: "json" };
import team from "../../data/team-coaching.json" with { type: "json" };
import roster from "../../data/players.json" with { type: "json" };

// The same packages and prices the public site shows.
export const catalog = coachingPackages(guide, individual, team, roster);
