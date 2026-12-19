import { env } from "./env.mjs";

function intakeWebhook(value) {
  const match = /^https:\/\/(?:discord|discordapp)\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w-]+)\/?(?:\?wait=(?:true|false))?$/i.exec(value);
  if (!match) return "";
  return `https://discord.com/api/webhooks/${match[1]}/${match[2]}?wait=true`;
}

// Posts to the private coaching channel. `subject` names the saved record in the logs.
export async function postToCoachingChannel(payload, subject) {
  const webhook = intakeWebhook(env("DISCORD_INTAKE_WEBHOOK_URL"));
  const token = env("DISCORD_BOT_TOKEN");
  const channel = env("DISCORD_INTAKE_CHANNEL_ID");
  const destinations = [];
  if (webhook) destinations.push({ url: webhook, via: "webhook" });
  if (token && /^\d{17,20}$/.test(channel)) {
    destinations.push({ url: `https://discord.com/api/v10/channels/${channel}/messages`, via: "bot" });
  }
  if (!destinations.length) {
    console.error(`No Discord message for ${subject}. Configure DISCORD_INTAKE_WEBHOOK_URL or DISCORD_BOT_TOKEN with DISCORD_INTAKE_CHANNEL_ID.`);
  }

  for (const { url, via } of destinations) {
    const headers = { "Content-Type": "application/json" };
    if (via === "bot") headers.Authorization = `Bot ${token}`;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(via === "webhook" ? { ...payload, username: "HONE Coaching Intake" } : payload),
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) return true;
      console.error(`Discord intake ${via} returned HTTP ${response.status} for ${subject}.`);
    } catch {
      // A lost response can mean Discord already posted it. Avoid a duplicate
      // and keep credentials from the request URL out of the logs.
      console.error(`Could not confirm Discord intake ${via} delivery for ${subject}.`);
      return false;
    }
  }
  return false;
}
