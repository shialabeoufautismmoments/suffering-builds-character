// The site comes in two looks: the standard pages, and the same pages as an early-2000s clan site in /clan/.
// Visitors switch with the button in the header (a.look) and their browser remembers which one they picked.
// This runs first on every page, so the other look never flashes up on the way. A link can pick a look too:
// sbchone.com/?look=clan
(() => {
  const FIRST = "standard"; // What people see until they pick.
  const KEY = "hone-look";
  const script = document.currentScript;
  const here = script.dataset.look || "standard";
  const site = new URL("../", script.src);

  // The same page in the other look. The "page not found" page can be at any address, so it names itself.
  function address(look, ask) {
    const page = script.dataset.page || window.location.pathname.split("/").pop();
    const url = new URL((look === "clan" ? "clan/" : "") + page, site);
    const params = new URLSearchParams(window.location.search);
    params.delete("look");
    if (ask) params.set("look", look);
    url.search = params;
    url.hash = window.location.hash;
    return url.href;
  }

  // Without storage, people stay in whichever look they opened.
  function picked() {
    try { return localStorage.getItem(KEY) || FIRST; } catch (error) { return here; }
  }

  function open(url) {
    document.documentElement.hidden = true;
    // The page being left doesn't start up, so a visit is only counted once.
    document.addEventListener("DOMContentLoaded", event => event.stopImmediatePropagation());
    try { sessionStorage.setItem(KEY, document.referrer); } catch (error) {}
    window.location.replace(url);
  }

  // The visit still counts as coming from wherever the first page was opened.
  try {
    const referrer = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (referrer !== null) Object.defineProperty(document, "referrer", { value: referrer, configurable: true });
  } catch (error) {}

  const asked = new URLSearchParams(window.location.search).get("look");
  const known = asked === "clan" || asked === "standard";
  if (known) {
    try { localStorage.setItem(KEY, asked); } catch (error) {}
  }
  const look = known ? asked : picked();
  if (look !== here) return open(address(look));
  if (asked !== null) history.replaceState(null, "", address(here));

  // The Back button can bring back a page as it was before the switch.
  window.addEventListener("pageshow", event => {
    if (event.persisted && picked() !== here) open(address(picked()));
  });

  document.addEventListener("click", event => {
    const button = event.target.closest("a.look");
    if (!button) return;
    event.stopImmediatePropagation(); // Not a click for the page's own scripts or statistics.
    button.href = address(here === "clan" ? "standard" : "clan", true);
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // Switching isn't a new page to go back from.
    event.preventDefault();
    open(button.href);
  });
})();
