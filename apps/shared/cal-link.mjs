// Dashboard pages that coaches can copy by mistake instead of their public link.
const PRIVATE_PAGES = new Set(["event-types", "bookings", "availability", "settings", "auth", "apps"]);

// Accepts a full link, "cal.com/name/event" or "name/event". Returns "" for
// anything that is not a public Cal.com page, because applicants are sent there.
export function calBookingUrl(value) {
  let link = String(value ?? "").trim();
  if (!link) return "";
  if (!/^[a-z][a-z\d+.-]*:/i.test(link)) {
    link = link.split("/")[0].includes(".") ? `https://${link}` : `https://cal.com/${link.replace(/^\/+/, "")}`;
  }
  let url;
  try {
    url = new URL(link);
  } catch {
    return "";
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.port) return "";
  if (!/^(?:[a-z\d-]+\.)*cal\.(?:com|eu)$/.test(url.hostname)) return "";
  const path = url.pathname.split("/").filter(Boolean);
  if (!path.length || PRIVATE_PAGES.has(path[0])) return "";
  // Links copied from an open calendar carry the month or day being viewed.
  return `https://${url.hostname}/${path.join("/")}`;
}

// The event type a link books, or "" when it lists several (a profile or team page).
export function calEventSlug(value) {
  const url = calBookingUrl(value);
  if (!url) return "";
  const path = new URL(url).pathname.split("/").filter(Boolean);
  if (path[0] === "forms") return "";
  return (["team", "d"].includes(path[0]) ? path[2] : path[1]) || "";
}
