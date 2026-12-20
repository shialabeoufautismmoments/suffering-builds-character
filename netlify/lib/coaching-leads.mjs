import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { COACHING_FOCUSES } from "../../apps/shared/coaching-focus.mjs";
import { parseSessionCount } from "../../apps/shared/session-count.mjs";

export const LEAD_STATUSES = ["New", "Contacted", "Qualified", "Booked", "Closed", "Archived"];
export const MONEY_RECEIVED = ["paid", "partly refunded", "refunded", "disputed"];

const leadStore = () => getStore({ name: "coachsbc-coaching-leads", consistency: "strong" });
const leadKey = id => `lead/${id}`;
const clean = (value, max = 5000) => String(value ?? "")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
  .trim()
  .slice(0, max);
const oneLine = (value, max = 500) => clean(value, max).replace(/\s+/g, " ");
const safeId = value => /^[a-zA-Z0-9-]{8,80}$/.test(String(value || "")) ? String(value) : "";
const referralCode = value => oneLine(value, 32).toUpperCase().replace(/[^A-Z0-9-]/g, "");
const pagePath = value => {
  const path = oneLine(value, 180).split(/[?#]/)[0];
  return path.startsWith("/") ? path : "";
};

function leadFields(input = {}) {
  return {
    name: oneLine(input.name, 80),
    discord: oneLine(input.discord, 80),
    game: oneLine(input.game, 80),
    rank: oneLine(input.rank, 80),
    role: oneLine(input.role, 120),
    service: oneLine(input.service, 80),
    sessionCount: parseSessionCount(input.sessionCount) || 1,
    availability: oneLine(input.availability, 200),
    vodUrl: oneLine(input.vodUrl, 500),
    goals: clean(input.goals, 1800),
    assignedCoachId: oneLine(input.assignedCoachId, 80),
    internalNotes: clean(input.internalNotes ?? input.notes, 3000),
    contactDate: oneLine(input.contactDate, 20),
    referralCode: referralCode(input.referralCode),
    landingPath: pagePath(input.landingPath),
    referrerHost: oneLine(input.referrerHost, 120).toLowerCase().replace(/[^a-z0-9.:-]/g, ""),
    utmSource: oneLine(input.utmSource, 100),
    utmMedium: oneLine(input.utmMedium, 100),
    utmCampaign: oneLine(input.utmCampaign, 120),
    utmContent: oneLine(input.utmContent, 120),
    utmTerm: oneLine(input.utmTerm, 120),
    convertedClientId: oneLine(input.convertedClientId, 80),
  };
}

export async function createCoachingLead(input = {}) {
  const now = new Date().toISOString();
  const id = randomUUID();
  const requestedStatus = oneLine(input.status, 30);
  const record = {
    id,
    ...leadFields(input),
    ...(COACHING_FOCUSES.includes(input.coachingFocus) ? { coachingFocus: input.coachingFocus } : {}),
    ...(input.packageId ? {
      packageId: oneLine(input.packageId), packageName: oneLine(input.packageName), packagePrice: oneLine(input.packagePrice),
      // The discounts on offer when they booked, so a later price change can't alter their total.
      ...(input.packageDiscounts?.length ? { packageDiscounts: input.packageDiscounts } : {}),
    } : {}),
    ...(input.preferredCoachId ? {
      preferredCoachId: oneLine(input.preferredCoachId, 80),
      preferredCoachName: oneLine(input.preferredCoachName, 80),
    } : {}),
    status: LEAD_STATUSES.includes(requestedStatus) ? requestedStatus : "New",
    source: oneLine(input.source, 30) || "website",
    acceptedPolicies: input.acceptedPolicies && typeof input.acceptedPolicies === "object"
      ? input.acceptedPolicies
      : null,
    createdAt: now,
    updatedAt: now,
  };
  const result = await leadStore().setJSON(leadKey(id), record, { onlyIfNew: true });
  if (result?.modified === false) throw new Error("Could not allocate a unique coaching lead ID.");
  return record;
}

export async function listCoachingLeads() {
  const store = leadStore();
  const result = await store.list({ prefix: "lead/" });
  const leads = (await Promise.all((result.blobs || []).map(blob =>
    store.get(blob.key, { type: "json" })
  ))).filter(Boolean);
  return leads.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

export async function readCoachingLead(id) {
  const normalizedId = safeId(id);
  return normalizedId ? leadStore().get(leadKey(normalizedId), { type: "json" }) : null;
}

async function changeLead(id, change) {
  const normalizedId = safeId(id);
  if (!normalizedId) return null;
  const store = leadStore();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await store.getWithMetadata(leadKey(normalizedId), { type: "json" });
    if (!current?.data) return null;
    const changes = change(current.data);
    if (!changes) return { before: current.data, lead: current.data };
    const lead = { ...current.data, ...changes, updatedAt: new Date().toISOString() };
    const result = await store.setJSON(leadKey(normalizedId), lead, { onlyIfMatch: current.etag });
    if (result?.modified === false) continue;
    // Netlify Blobs reports a failed conditional write as modified, only without an ETag.
    if (!result?.etag) {
      const saved = await store.get(leadKey(normalizedId), { type: "json" });
      if (saved?.updatedAt !== lead.updatedAt) throw new Error("The lead could not be saved. Please try again.");
    }
    return { before: current.data, lead };
  }
  throw new Error("This lead changed while it was being saved. Please try again.");
}

export async function updateCoachingLead(id, patch = {}) {
  const requestedStatus = oneLine(patch.status, 30);
  const result = await changeLead(id, current => ({
    ...leadFields({ ...current, ...patch }),
    status: LEAD_STATUSES.includes(requestedStatus) ? requestedStatus : current.status,
  }));
  return result && result.lead;
}

// Only Stripe's own records reach this function. Coach HQ edits cannot set a payment.
export const recordLeadPayment = (id, payment) => changeLead(id, ({ payment: current }) => {
  const sameSession = current?.sessionId === payment.sessionId;
  if (MONEY_RECEIVED.includes(current?.status)) {
    // A late event must not undo a payment or replace it with another checkout.
    if (!sameSession || !MONEY_RECEIVED.includes(payment.status)) return null;
  } else if (current && !sameSession && !MONEY_RECEIVED.includes(payment.status) && payment.createdAt <= current.createdAt) {
    return null;
  }
  return { payment };
});
