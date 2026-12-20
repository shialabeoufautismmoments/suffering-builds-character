import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { postToCoachingChannel } from "./coaching-channel.mjs";
import { env } from "./env.mjs";

const DISCORD = "https://discord.com/api/v10";
const WEBHOOK_NAME = "HONE Session Requests";
const VIEW_CHANNEL = 1n << 10n;
const RETRY_AFTER = 90_000;
const RETRY_WINDOW = 7 * 24 * 60 * 60 * 1000;

function webhookUrl(value) {
  const url = String(value || "").trim();
  if (!/^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d{17,20}\/[\w-]+$/.test(url)) return null;
  return `${url}?wait=true`;
}

// Returns the webhook for the private #coaches channel, or null when there isn't one the bot can use.
async function resolveWebhook() {
  const configured = env("DISCORD_SESSION_REQUEST_WEBHOOK_URL");
  if (configured) return webhookUrl(configured);

  const guild = env("DISCORD_GUILD_ID");
  const token = env("DISCORD_BOT_TOKEN");
  if (!token || !/^\d{17,20}$/.test(guild)) return null;

  const read = async path => {
    const response = await fetch(`${DISCORD}${path}`, {
      headers: { Authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(2500),
      redirect: "error",
    });
    // Without permission, waiting won't help. Any other failure may pass, so retry later.
    if ([401, 403, 404].includes(response.status)) return [];
    if (!response.ok) throw new Error(`Discord lookup returned ${response.status}.`);
    return response.json();
  };

  const channels = (await read(`/guilds/${guild}/channels`)).filter(channel => channel.name === "coaches" && channel.type === 0);
  if (channels.length !== 1) return null;
  const [channel] = channels;
  const everyone = channel.permission_overwrites?.find(item => item.id === guild && item.type === 0);
  // Requests name clients, so never post them where the whole server can read.
  if (!(BigInt(everyone?.deny || 0) & VIEW_CHANNEL)) return null;

  const hooks = (await read(`/channels/${channel.id}/webhooks`)).filter(hook =>
    hook.type === 1 && hook.name === WEBHOOK_NAME && hook.channel_id === channel.id && hook.token
  );
  return hooks.length === 1 ? webhookUrl(`https://discord.com/api/webhooks/${hooks[0].id}/${hooks[0].token}`) : null;
}

const notificationKey = ({ client, request }) =>
  `discord/session-request/${createHash("sha256").update(JSON.stringify([client.id, request.id])).digest("hex")}`;

function payload({ client, request }) {
  const text = value => String(value || "").replace(/[<>]/g, "").replace(/[\\*_~`|]/g, "\\$&");
  const fields = [{ name: "Sessions", value: String(request.sessionCount || 1), inline: true }];
  if (request.preferredTimes) fields.unshift({ name: "Preferred times", value: text(request.preferredTimes).slice(0, 300) || "None given" });
  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: `New session request · ${text(client.name).slice(0, 100) || "Client"}`,
      url: "https://sbchone.com/apps/hq/?view=today",
      fields,
      description: text(request.message).slice(0, 2000) || "Open Coach HQ to schedule coaching.",
      timestamp: request.createdAt,
    }],
  };
}

async function deliver(item, webhook) {
  // #coaching-forms already receives bookings, so a missing #coaches webhook never loses a request.
  if (!webhook) return postToCoachingChannel(payload(item), "a client session request");
  const response = await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload(item)),
    signal: AbortSignal.timeout(3500),
    redirect: "error",
  });
  if (!response.ok) console.error(`Session request webhook returned HTTP ${response.status}.`);
  return response.ok;
}

// Only requests saved after alerts went live carry the flag, so old ones are never posted.
export function openRequestNotifications(workspace, now = Date.now()) {
  return (workspace?.clients || []).filter(client => !client.archivedAt).flatMap(client =>
    (client.sessionRequests || [])
      .filter(request => request.notifyCoaches === true && request.status === "open" && Date.parse(request.createdAt) >= now - RETRY_WINDOW)
      .map(request => ({ client, request }))
  );
}

// Never throws. The request is already saved, and the scheduled function retries what didn't arrive.
export async function notifySessionRequests(items, { store, now = Date.now() } = {}) {
  if (!items.length) return;
  try {
    store ||= getStore({ name: "coachsbc-workspace", consistency: "strong" });
    const records = await Promise.all(items.map(async item => {
      const key = notificationKey(item);
      return { item, key, receipt: await store.getWithMetadata(key, { type: "json" }) };
    }));
    const due = records.filter(({ receipt }) => !receipt?.data?.sentAt && (receipt?.data?.retryAfter || 0) <= now).slice(0, 4);
    if (!due.length) return;

    const webhook = await resolveWebhook();
    const deliveries = await Promise.allSettled(due.map(async ({ item, key, receipt }) => {
      // Claim the request first, so the client app and the scheduled retry never both post it.
      const condition = receipt?.etag ? { onlyIfMatch: receipt.etag } : { onlyIfNew: true };
      const lease = await store.setJSON(key, { retryAfter: now + RETRY_AFTER }, condition);
      if (!lease.modified || !lease.etag) return;
      if (!await deliver(item, webhook)) return;
      await store.setJSON(key, { sentAt: new Date(now).toISOString(), via: webhook ? "coaches" : "coaching-forms" }, { onlyIfMatch: lease.etag });
    }));
    if (deliveries.some(result => result.status === "rejected")) {
      console.error("A session request notification did not complete. The scheduled function will retry.");
    }
  } catch {
    // Keep webhook credentials out of the logs.
    console.error("Session request notification did not complete. The scheduled function will retry.");
  }
}
