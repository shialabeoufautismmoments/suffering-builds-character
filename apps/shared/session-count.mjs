// One booking covers up to a year of weekly sessions, the most the HQ scheduler adds at once.
export const MAX_SESSIONS = 52;

// Returns null for anything but a whole number in range. Older forms leave the count out.
export function parseSessionCount(value = 1) {
  if (typeof value === "string" && /^[1-9]\d?$/.test(value)) value = Number(value);
  return Number.isInteger(value) && value >= 1 && value <= MAX_SESSIONS ? value : null;
}

export const countLabel = count => `${count} session${count === 1 ? "" : "s"}`;
