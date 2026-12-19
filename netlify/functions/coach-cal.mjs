import { verifySession } from "../lib/coach-auth.mjs";
import { connectCoach, connectionStatus, disconnectCoach, syncBookings } from "../lib/cal-bookings.mjs";

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export default async request => {
  if (!verifySession(request)) return json({ error: "Unlock the coaching app again." }, 401);
  if (!["GET", "POST", "PUT", "DELETE"].includes(request.method)) return json({ error: "Method not allowed." }, 405);

  let changed = 0;
  try {
    if (["PUT", "DELETE"].includes(request.method)) {
      const { coachId, apiKey } = await request.json().catch(() => ({}));
      if (typeof coachId !== "string" || !/^[\w-]{1,80}$/.test(coachId)) return json({ error: "Choose a coach." }, 400);
      if (request.method === "DELETE") await disconnectCoach(coachId);
      else {
        if (typeof apiKey !== "string" || !/^cal_[\w-]{8,200}$/.test(apiKey)) {
          return json({ error: "That doesn't look like a Cal.com API key. Keys start with cal_." }, 400);
        }
        await connectCoach(coachId, apiKey);
      }
    }
    if (["POST", "PUT"].includes(request.method)) changed = await syncBookings();
    return json({ changed, connections: await connectionStatus() });
  } catch (error) {
    console.error("Cal.com request failed:", error.message);
    return json({ error: error.message || "Could not update Cal.com." }, 502);
  }
};

export const config = { path: "/api/coach-cal" };
