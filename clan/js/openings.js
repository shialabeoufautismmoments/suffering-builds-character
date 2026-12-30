// Which coaches are taking clients. Coaches set this in Coach HQ. It loads once and every part of the page shares it.
export const OPENING_LABELS = { ask: "Ask about availability", open: "Accepting clients", waitlist: "Waitlist only" };

export const GAME_PAGES = {
  Overwatch: "overwatch-coaching.html", Deadlock: "deadlock-coaching.html",
  Valorant: "valorant-coaching.html", "Apex Legends": "apex-legends-coaching.html",
};

export const openingState = entries => entries.some(entry => entry.status === "open") ? "open" : entries.length ? "waitlist" : "ask";

let openings;
let pending;

export const currentOpenings = () => openings;

export function refreshOpenings() {
  if (pending) return pending;
  if (document.hidden) return Promise.resolve();
  pending = (async () => {
    try {
      const res = await fetch("/api/coaching-openings", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!Array.isArray(data.entries) || !Array.isArray(data.coaches) || !Array.isArray(data.games)) throw new Error();
      openings = data;
    } catch {
      openings = null;
    } finally {
      pending = undefined;
      showOpenings();
      document.dispatchEvent(new Event("openings"));
    }
  })();
  return pending;
}

// Lamps beside a game (data-availability) or a coach (data-coach-availability).
export function showOpenings() {
  const show = (element, matches) => {
    const state = openingState(openings?.entries.filter(matches) || []);
    element.dataset.state = state;
    element.textContent = OPENING_LABELS[state];
  };
  for (const element of document.querySelectorAll("[data-availability]:not(#application-opening)")) {
    show(element, entry => entry.game === element.dataset.availability);
  }
  for (const element of document.querySelectorAll("[data-coach-availability]")) {
    show(element, entry => entry.coach === element.dataset.coachAvailability);
  }
}
