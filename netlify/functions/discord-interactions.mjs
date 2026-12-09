import { getStore } from "@netlify/blobs";
import { availabilityMessage, readAvailability } from "../lib/client-availability.mjs";
import {
  DEFAULT_TIME_ZONE,
  auditMessage,
  autocompleteChoices,
  autocompleteResponse,
  buildDiscordFeedback,
  buildDiscordMatch,
  clean,
  clientMapStats,
  commandOptions,
  createMeetings,
  csvSet,
  dailyMatchSummaryMessages,
  discordId,
  discordTimestamp,
  effectiveReminderSettings,
  feedbackModal,
  findClientByCode,
  findClientByDiscordId,
  formatReminderOffsets,
  interactionUserId,
  isAuthorizedStaff,
  matchLogModal,
  messageResponse,
  modalValues,
  parseReminderOffsets,
  statsEmbed,
  upcomingMeetings,
  validDate,
  validTimeZone,
  verifyDiscordRequest,
  weeklyClientActivity,
  weeklyLeaderboardMessages,
  zonedTimeToUtc,
} from "../lib/discord-bot.mjs";

const WORKSPACE_STORE = "coachsbc-workspace";
const WORKSPACE_KEY = "shared/team-workspace-v2";
const PENDING_MATCH_PREFIX = "discord/pending-match/";
const APPLICATION_PUBLIC_KEY = "f4a732ae0b047c1d622b70e603ee13a63320855cc71a5203edb36c60f4fe51dc";
const CLIENT_MATCH_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
const PUBLIC_COMMANDS = new Set(["match-log", "me", "match-edit", "match-undo", "leaderboard", "feedback"]);

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { "Cache-Control": "no-store" },
});
const env = key => clean(globalThis.Netlify?.env?.get?.(key) || process.env[key] || "", 4000);
const workspaceStore = () => getStore({ name: WORKSPACE_STORE, consistency: "strong" });

async function readWorkspace(store) {
  return store.get(WORKSPACE_KEY, { type: "json", consistency: "strong" });
}

async function mutateWorkspace(store, mutate, attempts = 4) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const current = await store.getWithMetadata(WORKSPACE_KEY, { type: "json", consistency: "strong" });
    if (!current?.data) throw new Error("The coaching workspace has not been synced yet.");
    if (!current.etag) throw new Error("The workspace could not be locked for a safe update.");

    const result = await mutate(current.data);
    if (result?.skipWrite) return { workspace: current.data, result };
    const now = new Date().toISOString();
    current.data.cloud = {
      ...(current.data.cloud || {}),
      revision: Number(current.data.cloud?.revision || 0) + 1,
      updatedAt: now,
    };
    const write = await store.setJSON(WORKSPACE_KEY, current.data, { onlyIfMatch: current.etag });
    if (write.modified) return { workspace: current.data, result };
  }
  throw new Error("The workspace changed repeatedly. Run the command again.");
}

function unavailable(message) {
  return json(messageResponse({ content: `⚠️ ${message}` }));
}

function formatMeetingList(items) {
  if (!items.length) return "No upcoming meetings found.";
  const lines = [];
  for (const { meeting, client, instant, timeZone } of items.slice(0, 15)) {
    const who = clean(client?.name, 80) || "Unknown client";
    const line = `• **${who}** — ${discordTimestamp(instant)} (${timeZone})\n  ID: \`${meeting.id}\`${meeting.notes ? ` · ${clean(meeting.notes, 180)}` : ""}`;
    if ([...lines, line].join("\n").length > 1850) break;
    lines.push(line);
  }
  const remaining = items.length - lines.length;
  return `${lines.join("\n")}${remaining > 0 ? `\n…and ${remaining} more.` : ""}`;
}

function workspaceTimeZone(workspace) {
  const selected = env("COACH_TIME_ZONE") || clean(workspace?.settings?.timeZone, 80) || DEFAULT_TIME_ZONE;
  return validTimeZone(selected) ? selected : DEFAULT_TIME_ZONE;
}

function formatRecentMatches(workspace, client, limit = 5) {
  const matches = (workspace.matches || [])
    .filter(match => match.clientId === client.id)
    .sort((left, right) => String(right.createdAt || right.date || "").localeCompare(String(left.createdAt || left.date || "")))
    .slice(0, Math.max(1, Math.min(10, Number(limit) || 5)));
  if (!matches.length) return `**${clean(client.name, 100)}** has no logged matches.`;
  const heading = `🎮 **Recent matches for ${clean(client.name, 100)}**`;
  const lines = [];
  for (const match of matches) {
    const heroes = (match.heroes || []).slice(0, 4).join(", ");
    const line = `• **${clean(match.date, 10) || "No date"}** — ${clean(match.result, 20) || "Unknown"} on **${clean(match.map, 80) || "Unknown map"}**${heroes ? ` · ${clean(heroes, 180)}` : ""}\n  Match: \`${clean(match.id, 100)}\``;
    if (`${heading}\n${[...lines, line].join("\n")}`.length > 1900) break;
    lines.push(line);
  }
  return `${heading}\n${lines.join("\n")}`;
}

function resolveClient(workspace, { code, userId } = {}) {
  const normalizedCode = clean(code, 80);
  const normalizedUserId = discordId(userId);
  if (!normalizedCode && !normalizedUserId) {
    return { error: "Provide either a private client code or tag a linked Discord client." };
  }
  const byCode = normalizedCode ? findClientByCode(workspace, normalizedCode) : null;
  const byUser = normalizedUserId ? findClientByDiscordId(workspace, normalizedUserId) : null;
  if (normalizedCode && !byCode) return { error: "That client code was not found." };
  if (!normalizedCode && normalizedUserId && !byUser) {
    return { error: "That Discord user is not linked to a Coach HQ client. Link their numeric Discord User ID or provide their client code." };
  }
  if (byCode && byUser && byCode.id !== byUser.id) {
    return { error: "That code and Discord user are linked to different clients. Check the selection and try again." };
  }
  return { client: byCode || byUser };
}

export function resolveMatchClient(workspace, { actorId, code, userId, staff = false } = {}) {
  if (staff) return resolveClient(workspace, { code, userId });
  const coachHqClient = findClientByDiscordId(workspace, actorId);
  if (!coachHqClient) {
    return { error: "Your Discord account is not linked to a Coach HQ client profile. Ask a coach to add your numeric Discord User ID." };
  }
  const requestedByCode = clean(code, 80) ? findClientByCode(workspace, code) : null;
  if (clean(code, 80) && requestedByCode?.id !== coachHqClient.id) {
    return { error: "Clients can only log matches to their own linked Coach HQ profile." };
  }
  const requestedUserId = clean(userId, 80) ? discordId(userId) : "";
  if (clean(userId, 80) && requestedUserId !== discordId(actorId)) {
    return { error: "Clients can only log matches to their own linked Coach HQ profile." };
  }
  return { client: coachHqClient };
}

function isPublicInteraction(interaction) {
  if (PUBLIC_COMMANDS.has(interaction?.data?.name)) return true;
  if (interaction?.type !== 5) return false;
  const customId = clean(interaction.data?.custom_id, 100);
  return customId.startsWith("match-log:") || customId === "client-feedback";
}

function resolveSelfClient(workspace, interaction) {
  const client = findClientByDiscordId(workspace, interactionUserId(interaction));
  return client
    ? { client }
    : { error: "Your Discord account is not linked to a Coach HQ client profile. Ask a coach to add your numeric Discord User ID." };
}

export function resolveEditableMatch(workspace, interaction, matchId, staff, now = Date.now()) {
  const match = (workspace.matches || []).find(item => item.id === clean(matchId, 100));
  if (!match) return { error: "That match was not found. Choose one from autocomplete." };
  if (staff) return { match, client: (workspace.clients || []).find(client => client.id === match.clientId) };
  const own = resolveSelfClient(workspace, interaction);
  if (own.error) return own;
  if (match.clientId !== own.client.id) return { error: "Clients can only change matches on their own linked profile." };
  const createdAt = new Date(match.createdAt).getTime();
  if (!Number.isFinite(createdAt) || now - createdAt > CLIENT_MATCH_EDIT_WINDOW_MS) {
    return { error: "Clients can edit or undo only matches logged in the past 24 hours. Ask a coach to change an older match." };
  }
  return { match, client: own.client };
}

async function postDiscordMessage(channelId, content) {
  const token = env("DISCORD_BOT_TOKEN");
  const destination = discordId(channelId);
  if (!destination) return { ok: false, error: "A Discord destination channel is not configured." };
  if (!token) return { ok: false, error: "DISCORD_BOT_TOKEN is not configured." };
  try {
    const response = await fetch(`https://discord.com/api/v10/channels/${destination}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    });
    if (!response.ok) return { ok: false, error: `Discord rejected the message (${response.status}).` };
    return { ok: true };
  } catch (error) {
    console.error("Discord message failed:", error?.message || error);
    return { ok: false, error: "Discord could not be reached." };
  }
}

async function postAudit(interaction, { action, clientName, details = [] }) {
  return postDiscordMessage(env("DISCORD_AUDIT_CHANNEL_ID"), auditMessage({
    action,
    actorId: interactionUserId(interaction),
    clientName,
    details,
  }));
}

function auditWarning(audit) {
  return audit.ok ? "" : `\n⚠️ Audit log warning: ${audit.error}`;
}

function defaultReminderOffsets() {
  const parsed = parseReminderOffsets(env("DISCORD_REMINDER_OFFSETS_MINUTES") || "1440,60");
  return parsed.values || [1440, 60];
}

async function handleClientStats(interaction, workspace) {
  const options = commandOptions(interaction.data?.options);
  const resolved = resolveClient(workspace, { code: options.code, userId: options.client });
  if (resolved.error) return unavailable(resolved.error);
  const stats = clientMapStats(workspace, resolved.client, options.map);
  return json(messageResponse({ embeds: [statsEmbed(stats)] }));
}

async function handleMatchLogCommand(interaction, store, staff) {
  const workspace = await readWorkspace(store);
  if (!workspace) return unavailable("The coaching workspace has not been synced yet.");
  const options = commandOptions(interaction.data?.options);
  const resolved = resolveMatchClient(workspace, {
    actorId: interactionUserId(interaction),
    code: options.code,
    userId: options.client,
    staff,
  });
  if (resolved.error) return unavailable(resolved.error);
  const map = clean(options.map, 80);
  const result = clean(options.result, 10);
  const date = clean(options.date, 10) || new Date().toISOString().slice(0, 10);
  if (!map) return unavailable("Choose or enter a map.");
  if (!["Win", "Loss", "Draw"].includes(result)) return unavailable("Choose Win, Loss, or Draw.");
  if (!validDate(date)) return unavailable("Use a real match date in YYYY-MM-DD format.");

  const pending = {
    clientId: resolved.client.id,
    map,
    result,
    date,
    guildId: interaction.guild_id,
    channelId: interaction.channel_id,
    createdByDiscordId: interactionUserId(interaction),
    expiresAt: Date.now() + 15 * 60 * 1000,
  };
  await store.setJSON(`${PENDING_MATCH_PREFIX}${interaction.id}`, pending);
  return json(matchLogModal({
    customId: `match-log:${interaction.id}`,
    clientName: resolved.client.name,
    map,
    result,
  }));
}

async function handleMatchLogModal(interaction, store) {
  const commandId = clean(interaction.data?.custom_id, 100).replace(/^match-log:/, "");
  if (!commandId || commandId === interaction.data?.custom_id) return unavailable("This match form is not recognized.");
  const pendingKey = `${PENDING_MATCH_PREFIX}${commandId}`;
  const pending = await store.get(pendingKey, { type: "json", consistency: "strong" });
  if (!pending || Number(pending.expiresAt) < Date.now()) return unavailable("This match form expired. Run /match-log again.");
  if (pending.guildId !== interaction.guild_id || pending.createdByDiscordId !== interactionUserId(interaction)) {
    return unavailable("This match form belongs to a different server or coach.");
  }

  const values = modalValues(interaction.data?.components);
  const match = buildDiscordMatch({
    id: `discord-match-${commandId}`,
    clientId: pending.clientId,
    date: pending.date,
    map: pending.map,
    result: pending.result,
    type: values.match_type,
    role: values.role,
    heroes: values.heroes,
    replayCode: values.replay_code,
    notes: values.notes,
    createdBy: interactionUserId(interaction),
  });
  if (!match) return unavailable("The match form contained invalid data. Run /match-log again.");

  const outcome = await mutateWorkspace(store, workspace => {
    const client = (workspace.clients || []).find(item => item.id === pending.clientId);
    if (!client) return { skipWrite: true, error: "That client no longer exists." };
    workspace.matches ||= [];
    const duplicate = workspace.matches.some(item => item.id === match.id);
    if (duplicate) return { skipWrite: true, duplicate: true, client };
    workspace.matches.push(match);
    return { client, match };
  });
  if (outcome.result?.error) return unavailable(outcome.result.error);
  await store.delete(pendingKey).catch(() => {});
  const { client, duplicate } = outcome.result;
  if (duplicate) return json(messageResponse({ content: "✅ That match was already logged." }));

  const audit = await postAudit(interaction, {
    action: "Match logged",
    clientName: client.name,
    details: [
      `${match.date} • ${match.map} • ${match.result}`,
      `${match.type}${match.role ? ` • ${match.role}` : ""}`,
      match.replayCode ? `Replay: ${match.replayCode}` : "",
    ],
  });
  return json(messageResponse({
    content: `✅ Logged a **${match.result}** on **${match.map}** for **${clean(client.name, 100)}**${match.role ? ` (${match.role})` : ""}.${auditWarning(audit)}`,
  }));
}

async function handleMatchEdit(interaction, store, staff) {
  const options = commandOptions(interaction.data?.options);
  const editableFields = ["map", "result", "role", "heroes", "replay-code", "notes"];
  const provided = editableFields.filter(field => Object.hasOwn(options, field));
  if (!provided.length) return unavailable("Provide at least one corrected field.");

  const outcome = await mutateWorkspace(store, workspace => {
    const resolved = resolveEditableMatch(workspace, interaction, options.match, staff);
    if (resolved.error) return { skipWrite: true, error: resolved.error };
    const { match, client } = resolved;
    const loggedDate = validDate(match.date)
      ? match.date
      : (Number.isFinite(new Date(match.createdAt).getTime()) ? new Date(match.createdAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));
    const normalized = buildDiscordMatch({
      id: match.id,
      clientId: match.clientId,
      date: loggedDate,
      map: Object.hasOwn(options, "map") ? options.map : match.map,
      result: Object.hasOwn(options, "result") ? options.result : match.result,
      type: match.type,
      role: Object.hasOwn(options, "role") ? options.role : match.role,
      heroes: Object.hasOwn(options, "heroes") ? options.heroes : (match.heroes || []).join(","),
      replayCode: Object.hasOwn(options, "replay-code") ? options["replay-code"] : match.replayCode,
      notes: Object.hasOwn(options, "notes") ? options.notes : match.notes,
      createdBy: match.createdByDiscordId || interactionUserId(interaction),
    });
    if (!normalized) return { skipWrite: true, error: "The corrected match data is invalid." };
    const before = { map: match.map, result: match.result };
    for (const field of provided) {
      if (field === "replay-code") match.replayCode = normalized.replayCode;
      else if (field === "map") Object.assign(match, { map: normalized.map, mode: normalized.mode });
      else match[field] = normalized[field];
    }
    match.updatedAt = new Date().toISOString();
    match.editedByDiscordId = interactionUserId(interaction);
    return { match, client, provided, before };
  });
  if (outcome.result?.error) return unavailable(outcome.result.error);
  const { match, client, provided: changedFields, before } = outcome.result;
  const audit = await postAudit(interaction, {
    action: "Match edited",
    clientName: client?.name,
    details: [
      `Fields: ${changedFields.join(", ")}`,
      before.map !== match.map ? `Map: ${before.map || "—"} → ${match.map}` : "",
      before.result !== match.result ? `Result: ${before.result || "—"} → ${match.result}` : "",
      `Match ID: ${match.id}`,
    ],
  });
  return json(messageResponse({
    content: `✅ Updated **${clean(client?.name, 100) || "client"}**’s match on **${match.map}** (${match.result}).${auditWarning(audit)}`,
  }));
}

async function handleMatchUndo(interaction, store, staff) {
  const options = commandOptions(interaction.data?.options);
  if (options.confirm !== true) return unavailable("Set confirm to True to remove the match.");
  const outcome = await mutateWorkspace(store, workspace => {
    const resolved = resolveEditableMatch(workspace, interaction, options.match, staff);
    if (resolved.error) return { skipWrite: true, error: resolved.error };
    const index = workspace.matches.findIndex(match => match.id === resolved.match.id);
    if (index < 0) return { skipWrite: true, error: "That match was not found." };
    const [removed] = workspace.matches.splice(index, 1);
    workspace.discordMatchUndoLog ||= [];
    workspace.discordMatchUndoLog.push({
      id: `undo-${interaction.id}`,
      match: removed,
      removedAt: new Date().toISOString(),
      removedByDiscordId: interactionUserId(interaction),
    });
    workspace.discordMatchUndoLog = workspace.discordMatchUndoLog.slice(-100);
    return { match: removed, client: resolved.client };
  });
  if (outcome.result?.error) return unavailable(outcome.result.error);
  const { match, client } = outcome.result;
  const audit = await postAudit(interaction, {
    action: "Match removed",
    clientName: client?.name,
    details: [`${match.date || "No date"} • ${match.map || "Unknown map"} • ${match.result || "Unknown result"}`, `Match ID: ${match.id}`],
  });
  return json(messageResponse({
    content: `✅ Removed the accidental **${clean(match.result, 20)}** on **${clean(match.map, 80)}** for **${clean(client?.name, 100) || "client"}**.${auditWarning(audit)}`,
  }));
}

async function handleMe(interaction, store) {
  const workspace = await readWorkspace(store);
  if (!workspace) return unavailable("The coaching workspace has not been synced yet.");
  const resolved = resolveSelfClient(workspace, interaction);
  if (resolved.error) return unavailable(resolved.error);
  const client = resolved.client;
  const subcommand = interaction.data?.options?.[0];
  const options = commandOptions(subcommand?.options);
  if (subcommand?.name === "stats") return json(messageResponse({ embeds: [statsEmbed(clientMapStats(workspace, client, options.map))] }));
  if (subcommand?.name === "schedule") return json(messageResponse({ content: formatMeetingList(upcomingMeetings(workspace, client)) }));
  if (subcommand?.name === "reminders") {
    const settings = effectiveReminderSettings(client, defaultReminderOffsets());
    return json(messageResponse({ content: `🔔 Your reminders are **${settings.paused ? "paused" : "active"}** at **${formatReminderOffsets(settings.offsets)}** before each meeting.` }));
  }
  if (subcommand?.name === "recent-matches") return json(messageResponse({ content: formatRecentMatches(workspace, client, options.limit) }));
  if (subcommand?.name === "goals") {
    const activity = weeklyClientActivity(workspace, new Date(), workspaceTimeZone(workspace)).find(row => row.client.id === client.id);
    if (!activity?.target) return json(messageResponse({ content: `🎯 **${clean(client.name, 100)}** does not have a weekly match goal yet.` }));
    return json(messageResponse({
      content: `🎯 **Weekly match goal**\nProgress: **${activity.games}/${activity.target} games (${activity.goalPercent}%)**\nWeek started: **${activity.window.startDate}**`,
    }));
  }
  return unavailable("Unknown /me subcommand.");
}

async function handleGoals(interaction, store) {
  const subcommand = interaction.data?.options?.[0];
  const options = commandOptions(subcommand?.options);
  if (!["set", "clear"].includes(subcommand?.name)) return unavailable("Unknown goals subcommand.");
  const target = Number(options["weekly-games"]);
  if (subcommand.name === "set" && (!Number.isInteger(target) || target < 1 || target > 500)) {
    return unavailable("Weekly games must be a whole number from 1 to 500.");
  }
  const outcome = await mutateWorkspace(store, workspace => {
    const resolved = resolveClient(workspace, { code: options.code, userId: options.client });
    if (resolved.error) return { skipWrite: true, error: resolved.error };
    const client = resolved.client;
    const now = new Date().toISOString();
    client.discordGoals = {
      ...(client.discordGoals || {}),
      weeklyMatches: subcommand.name === "set" ? target : 0,
      updatedAt: now,
      updatedByDiscordId: interactionUserId(interaction),
    };
    client.updatedAt = now;
    return { client, target: client.discordGoals.weeklyMatches };
  });
  if (outcome.result?.error) return unavailable(outcome.result.error);
  const { client } = outcome.result;
  const audit = await postAudit(interaction, {
    action: subcommand.name === "set" ? "Weekly match goal set" : "Weekly match goal cleared",
    clientName: client.name,
    details: [subcommand.name === "set" ? `Target: ${target} games per week` : "Weekly target removed"],
  });
  return json(messageResponse({
    content: subcommand.name === "set"
      ? `✅ Set **${clean(client.name, 100)}**’s weekly goal to **${target} games**.${auditWarning(audit)}`
      : `✅ Cleared **${clean(client.name, 100)}**’s weekly match goal.${auditWarning(audit)}`,
  }));
}

async function handleLeaderboard(interaction, store) {
  const workspace = await readWorkspace(store);
  if (!workspace) return unavailable("The coaching workspace has not been synced yet.");
  const messages = weeklyLeaderboardMessages(workspace, new Date(), workspaceTimeZone(workspace));
  if (messages.length === 1) return json(messageResponse({ content: messages[0] }));
  let posted = 0;
  for (const content of messages) {
    const result = await postDiscordMessage(interaction.channel_id, content);
    if (!result.ok) return unavailable(`${result.error} Posted ${posted} of ${messages.length} leaderboard messages.`);
    posted += 1;
  }
  return json(messageResponse({ content: `✅ Posted the weekly leaderboard in <#${interaction.channel_id}>.` }));
}

async function handleFeedbackCommand(interaction, store) {
  const workspace = await readWorkspace(store);
  if (!workspace) return unavailable("The coaching workspace has not been synced yet.");
  const resolved = resolveSelfClient(workspace, interaction);
  return resolved.error ? unavailable(resolved.error) : json(feedbackModal());
}

async function handleFeedbackModal(interaction, store) {
  const values = modalValues(interaction.data?.components);
  const outcome = await mutateWorkspace(store, workspace => {
    const resolved = resolveSelfClient(workspace, interaction);
    if (resolved.error) return { skipWrite: true, error: resolved.error };
    const feedback = buildDiscordFeedback({
      id: `discord-feedback-${interaction.id}`,
      clientId: resolved.client.id,
      category: values.category,
      rating: values.rating,
      message: values.message,
      followUp: values.follow_up,
      context: values.context,
      submittedBy: interactionUserId(interaction),
    });
    if (!feedback) return { skipWrite: true, error: "The feedback form contained invalid data." };
    workspace.feedback ||= [];
    if (workspace.feedback.some(item => item.id === feedback.id)) return { skipWrite: true, duplicate: true, client: resolved.client };
    workspace.feedback.push(feedback);
    return { client: resolved.client, feedback };
  });
  if (outcome.result?.error) return unavailable(outcome.result.error);
  if (outcome.result?.duplicate) return json(messageResponse({ content: "✅ Your feedback was already submitted." }));
  const { client, feedback } = outcome.result;
  const audit = await postAudit(interaction, {
    action: "Client feedback submitted",
    clientName: client.name,
    details: [`Category: ${feedback.category}`, feedback.rating ? `Rating: ${feedback.rating}/5` : "No rating", `Follow-up requested: ${feedback.issue ? "yes" : "no"}`],
  });
  return json(messageResponse({
    content: `✅ Thanks, **${clean(client.name, 100)}**. Your private feedback was saved for the coaching team.${auditWarning(audit)}`,
  }));
}

async function handleMeetingSchedule(interaction, store, options) {
  if (!env("DISCORD_BOT_TOKEN")) return unavailable("DISCORD_BOT_TOKEN is not configured on Netlify, so reminders cannot be delivered.");
  const date = clean(options.date, 10);
  const time = clean(options.time, 5);
  const repeatWeeks = Math.max(1, Math.min(52, Number(options["repeat-weeks"] || 1)));
  if (!Number.isInteger(repeatWeeks)) return unavailable("Repeat weeks must be a whole number from 1 to 52.");

  const outcome = await mutateWorkspace(store, workspace => {
    const resolved = resolveClient(workspace, { code: options.code, userId: options.client });
    if (resolved.error) return { skipWrite: true, error: resolved.error };
    const client = resolved.client;
    const timeZone = clean(options.timezone, 80)
      || env("COACH_TIME_ZONE")
      || clean(workspace.settings?.timeZone, 80)
      || DEFAULT_TIME_ZONE;
    if (!validTimeZone(timeZone)) return { skipWrite: true, error: "Use a valid IANA timezone such as America/Winnipeg." };
    const instant = zonedTimeToUtc(date, time, timeZone);
    if (!instant) return { skipWrite: true, error: "Use a real date (YYYY-MM-DD) and 24-hour time (HH:MM). The selected time must exist in that timezone." };
    if (instant.getTime() <= Date.now()) return { skipWrite: true, error: "The first meeting must be in the future." };

    const channelId = discordId(options.channel || interaction.channel_id || env("DISCORD_REMINDER_CHANNEL_ID"));
    if (!channelId) return { skipWrite: true, error: "Choose a Discord reminder channel or configure DISCORD_REMINDER_CHANNEL_ID." };
    const userId = discordId(options.client || client.discordId || client.discord);
    if (!userId) return { skipWrite: true, error: "Choose the Discord client to ping, or link a numeric Discord User ID in Coach HQ." };

    const meetings = createMeetings({
      clientId: client.id,
      date,
      time,
      timeZone,
      notes: options.notes,
      repeatWeeks,
      channelId,
      userId,
      createdBy: interactionUserId(interaction),
    });
    workspace.scheduled ||= [];
    workspace.scheduled.push(...meetings);
    return { meetings, client, instant, timeZone, channelId, userId };
  });

  if (outcome.result?.error) return unavailable(outcome.result.error);
  const { meetings, client, instant, timeZone, channelId, userId } = outcome.result;
  const series = meetings.length > 1 ? ` and ${meetings.length - 1} weekly repeat${meetings.length === 2 ? "" : "s"}` : "";
  const audit = await postAudit(interaction, {
    action: "Meeting scheduled",
    clientName: client.name,
    details: [
      `${meetings[0].date} at ${meetings[0].time} (${timeZone})`,
      meetings.length > 1 ? `${meetings.length} weekly meetings` : "One-time meeting",
      `Meeting ID: ${meetings[0].id}`,
    ],
  });
  return json(messageResponse({
    content: `✅ Scheduled **${clean(client.name, 100)}** for ${discordTimestamp(instant)} (${timeZone})${series}.\nReminders will ping <@${userId}> in <#${channelId}>. First meeting ID: \`${meetings[0].id}\`${auditWarning(audit)}`,
  }));
}

async function handleMeetingList(store, options) {
  const workspace = await readWorkspace(store);
  if (!workspace) return unavailable("The coaching workspace has not been synced yet.");
  let filter = "";
  if (options.code || options.client) {
    const resolved = resolveClient(workspace, { code: options.code, userId: options.client });
    if (resolved.error) return unavailable(resolved.error);
    filter = resolved.client;
  }
  const items = upcomingMeetings(workspace, filter);
  return json(messageResponse({ content: formatMeetingList(items) }));
}

async function handleMeetingCancel(interaction, store, options) {
  const meetingId = clean(options["meeting-id"], 100);
  const cancelSeries = options.series === true;
  const outcome = await mutateWorkspace(store, workspace => {
    const meeting = (workspace.scheduled || []).find(item => item.id === meetingId);
    if (!meeting) return { skipWrite: true, error: "That meeting ID was not found." };
    const targets = cancelSeries && meeting.recurId
      ? workspace.scheduled.filter(item => item.recurId === meeting.recurId && !item.done)
      : [meeting];
    const now = new Date().toISOString();
    targets.forEach(item => Object.assign(item, {
      done: true,
      cancelled: true,
      cancelledByDiscordId: interactionUserId(interaction),
      cancelledAt: now,
      updatedAt: now,
    }));
    const client = (workspace.clients || []).find(item => item.id === meeting.clientId);
    return { count: targets.length, client, meeting };
  });
  if (outcome.result?.error) return unavailable(outcome.result.error);
  const { count, client, meeting } = outcome.result;
  const audit = await postAudit(interaction, {
    action: "Meeting cancelled",
    clientName: client?.name,
    details: [`${count} meeting${count === 1 ? "" : "s"}`, `Meeting ID: ${meeting.id}`],
  });
  return json(messageResponse({
    content: `✅ Cancelled ${count} meeting${count === 1 ? "" : "s"}${client ? ` for **${clean(client.name, 100)}**` : ""}. No pending reminders will be sent.${auditWarning(audit)}`,
  }));
}

async function handleMeeting(interaction, store) {
  const subcommand = interaction.data?.options?.[0];
  const options = commandOptions(subcommand?.options);
  if (subcommand?.name === "schedule") return handleMeetingSchedule(interaction, store, options);
  if (subcommand?.name === "list") return handleMeetingList(store, options);
  if (subcommand?.name === "cancel") return handleMeetingCancel(interaction, store, options);
  return unavailable("Unknown meeting subcommand.");
}

async function handleReminders(interaction, store) {
  const subcommand = interaction.data?.options?.[0];
  const options = commandOptions(subcommand?.options);
  if (!["set", "status", "pause", "resume"].includes(subcommand?.name)) return unavailable("Unknown reminders subcommand.");

  if (subcommand.name === "status") {
    const workspace = await readWorkspace(store);
    if (!workspace) return unavailable("The coaching workspace has not been synced yet.");
    const resolved = resolveClient(workspace, { code: options.code, userId: options.client });
    if (resolved.error) return unavailable(resolved.error);
    const settings = effectiveReminderSettings(resolved.client, defaultReminderOffsets());
    return json(messageResponse({
      content: `🔔 **${clean(resolved.client.name, 100)}** reminders are **${settings.paused ? "paused" : "active"}**.\nOffsets: **${formatReminderOffsets(settings.offsets)}**${settings.customized ? " (client-specific)" : " (server default)"}.`,
    }));
  }

  const parsed = subcommand.name === "set" ? parseReminderOffsets(options.offsets) : null;
  if (parsed?.error) return unavailable(parsed.error);
  const outcome = await mutateWorkspace(store, workspace => {
    const resolved = resolveClient(workspace, { code: options.code, userId: options.client });
    if (resolved.error) return { skipWrite: true, error: resolved.error };
    const client = resolved.client;
    const existing = client.discordReminderSettings || {};
    const now = new Date().toISOString();
    client.discordReminderSettings = {
      ...existing,
      ...(subcommand.name === "set" ? { offsetsMinutes: parsed.values } : {}),
      ...(subcommand.name === "pause" ? { paused: true } : {}),
      ...(subcommand.name === "resume" ? { paused: false } : {}),
      updatedAt: now,
      updatedByDiscordId: interactionUserId(interaction),
    };
    client.updatedAt = now;
    return { client, settings: effectiveReminderSettings(client, defaultReminderOffsets()) };
  });
  if (outcome.result?.error) return unavailable(outcome.result.error);

  const { client, settings } = outcome.result;
  const action = subcommand.name === "set"
    ? "Reminder schedule changed"
    : subcommand.name === "pause"
      ? "Reminders paused"
      : "Reminders resumed";
  const audit = await postAudit(interaction, {
    action,
    clientName: client.name,
    details: [`Offsets: ${formatReminderOffsets(settings.offsets)}`, `State: ${settings.paused ? "paused" : "active"}`],
  });
  return json(messageResponse({
    content: `✅ **${clean(client.name, 100)}** reminders are now **${settings.paused ? "paused" : "active"}** at **${formatReminderOffsets(settings.offsets)}** before each meeting.${auditWarning(audit)}`,
  }));
}

async function handleDailySummary(interaction, store) {
  const workspace = await readWorkspace(store);
  if (!workspace) return unavailable("The coaching workspace has not been synced yet.");
  const options = commandOptions(interaction.data?.options);
  const channelId = discordId(options.channel || env("DISCORD_DAILY_SUMMARY_CHANNEL_ID") || interaction.channel_id);
  if (!channelId) return unavailable("Choose a destination channel or configure DISCORD_DAILY_SUMMARY_CHANNEL_ID.");

  const messages = dailyMatchSummaryMessages(workspace, new Date(), 1900, env("COACH_TIME_ZONE") || DEFAULT_TIME_ZONE);
  let posted = 0;
  for (const content of messages) {
    const result = await postDiscordMessage(channelId, content);
    if (!result.ok) {
      const progress = posted ? ` Posted ${posted} of ${messages.length} summary messages before the failure.` : "";
      return unavailable(`${result.error}${progress}`);
    }
    posted += 1;
  }
  return json(messageResponse({
    content: `✅ Posted the past-24-hour client match summary in <#${channelId}>. This manual report does not replace the next automatic daily post.`,
  }));
}

async function handleAvailability(interaction, store) {
  const options = commandOptions(interaction.data?.options);
  const workspace = await readWorkspace(store);
  const client = (workspace?.clients || []).find(item => item.id === options.client && !item.archivedAt);
  if (!client) return unavailable("Choose an active client from the autocomplete list.");

  const horizon = options.days ?? 7;
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 7) return unavailable("Choose between 1 and 7 days.");
  const destination = options.channel ? discordId(options.channel) : "";
  if (options.channel && !interaction.data?.resolved?.channels?.[destination]) {
    return unavailable("Choose a destination channel in this server.");
  }

  const now = Date.now();
  const content = availabilityMessage(client.name, await readAvailability(client.id, now), { now, horizon });
  if (!content) return unavailable("This client has no available times saved in that date range.");

  if (!destination || destination === interaction.channel_id) return json(messageResponse({ content }));
  const result = await postDiscordMessage(destination, content);
  if (!result.ok) return unavailable(result.error);
  return json(messageResponse({ content: `Posted availability in <#${destination}>.`, ephemeral: true }));
}

export default async request => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const rawBody = await request.text();
  const signature = request.headers.get("x-signature-ed25519") || "";
  const timestamp = request.headers.get("x-signature-timestamp") || "";
  const publicKey = env("DISCORD_PUBLIC_KEY") || APPLICATION_PUBLIC_KEY;
  if (!verifyDiscordRequest({ publicKey, signature, timestamp, body: rawBody })) {
    return json({ error: "Invalid Discord request signature." }, 401);
  }

  let interaction;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }
  if (interaction.type === 1) return json({ type: 1 });
  if (![2, 4, 5].includes(interaction.type)) return unavailable("This interaction type is not supported.");

  const guildId = env("DISCORD_GUILD_ID");
  const staff = guildId && isAuthorizedStaff(interaction, {
    guildId,
    roleIds: csvSet(env("DISCORD_STAFF_ROLE_IDS")),
    userIds: csvSet(env("DISCORD_STAFF_USER_IDS")),
  });
  const guildMember = interaction.guild_id === guildId && !!interactionUserId(interaction);
  const publicAccess = guildMember && isPublicInteraction(interaction);
  if (interaction.type === 4 && !staff && !publicAccess) return json(autocompleteResponse([]));
  if (!guildId) return unavailable("DISCORD_GUILD_ID is not configured on Netlify.");
  if (!staff && !publicAccess) return unavailable("This command is limited to configured coaching staff.");

  try {
    const store = workspaceStore();
    if (interaction.type === 4) {
      const workspace = await readWorkspace(store);
      if (!workspace) return json(autocompleteResponse([]));
      const ownClient = !staff && publicAccess ? findClientByDiscordId(workspace, interactionUserId(interaction)) : null;
      const ownMatches = ownClient ? (workspace.matches || []).filter(match => match.clientId === ownClient.id) : [];
      const visibleMatches = ["match-edit", "match-undo"].includes(interaction.data?.name)
        ? ownMatches.filter(match => Date.now() - new Date(match.createdAt).getTime() <= CLIENT_MATCH_EDIT_WINDOW_MS)
        : ownMatches;
      const visibleWorkspace = !staff && publicAccess ? {
        ...workspace,
        clients: [ownClient].filter(Boolean),
        matches: visibleMatches,
      } : workspace;
      return json(autocompleteResponse(autocompleteChoices(visibleWorkspace, interaction)));
    }
    if (interaction.type === 5) {
      if (clean(interaction.data?.custom_id, 100).startsWith("match-log:")) return handleMatchLogModal(interaction, store);
      if (clean(interaction.data?.custom_id, 100) === "client-feedback") return handleFeedbackModal(interaction, store);
      return unavailable("Unknown form submission.");
    }
    if (interaction.data?.name === "client-stats") {
      const workspace = await readWorkspace(store);
      if (!workspace) return unavailable("The coaching workspace has not been synced yet.");
      return handleClientStats(interaction, workspace);
    }
    if (interaction.data?.name === "match-log") return handleMatchLogCommand(interaction, store, staff);
    if (interaction.data?.name === "match-edit") return handleMatchEdit(interaction, store, staff);
    if (interaction.data?.name === "match-undo") return handleMatchUndo(interaction, store, staff);
    if (interaction.data?.name === "me") return handleMe(interaction, store);
    if (interaction.data?.name === "meeting") return handleMeeting(interaction, store);
    if (interaction.data?.name === "reminders") return handleReminders(interaction, store);
    if (interaction.data?.name === "goals") return handleGoals(interaction, store);
    if (interaction.data?.name === "leaderboard") return handleLeaderboard(interaction, store);
    if (interaction.data?.name === "feedback") return handleFeedbackCommand(interaction, store);
    if (interaction.data?.name === "daily-summary") return handleDailySummary(interaction, store);
    if (interaction.data?.name === "availability") return handleAvailability(interaction, store);
    return unavailable("Unknown command. Re-register the Discord commands and try again.");
  } catch (error) {
    console.error("Discord interaction failed:", error?.message || error);
    return unavailable(error?.message || "The command could not be completed.");
  }
};

export const config = { path: "/api/discord" };
