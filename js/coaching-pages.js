// Shared by the homepage, the game pages and links into the application.
const CoachingPages = (() => {
  let openings;
  let loading = false;

  function updateStatus() {
    const field = document.getElementById('application-opening');
    if (field) {
      const game = document.getElementById('coaching-game').value;
      field.hidden = !document.querySelector(`.game-card [data-availability="${CSS.escape(game)}"]`);
      field.dataset.availability = game;
    }
    for (const element of document.querySelectorAll('[data-availability]')) {
      const entries = openings?.entries.filter(item => item.game === element.dataset.availability) || [];
      const accepting = entries.filter(item => item.status === 'open');
      const state = accepting.length ? 'open' : entries.length ? 'waitlist' : 'ask';
      const labels = { ask: 'Ask about availability', open: 'Accepting clients', waitlist: 'Waitlist only' };
      element.dataset.state = state;
      const names = accepting.map(item => openings.coaches.find(c => c.id === item.coach)?.name).filter(Boolean);
      element.textContent = names.length && !element.closest('.game-card') ? names.join(', ') + ' · ' + labels.open : labels[state];
      const roster = document.getElementById('available-coaches');
      if (roster && element.dataset.availability === document.body.dataset.game) {
        roster.replaceChildren();
        for (const entry of entries) {
          const coach = openings.coaches.find(c => c.id === entry.coach);
          if (!coach) continue;
          const li = document.createElement('li');
          li.textContent = coach.name + ' · ' + labels[entry.status];
          roster.append(li);
        }
        element.textContent = labels[state];
        document.getElementById('game-apply').textContent = state === 'waitlist' ? 'Apply for the waitlist' : 'Apply for coaching';
      }
    }
  }

  async function refresh() {
    if (loading || document.hidden) return;
    loading = true;
    try {
      const res = await fetch('/api/coaching-openings', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!Array.isArray(data.entries) || !Array.isArray(data.coaches)) throw new Error();
      openings = data;
    } catch {
      openings = null;
    } finally {
      loading = false;
      updateStatus();
    }
  }

  function setupLinks() {
    const source = new URLSearchParams(location.search);
    for (const link of document.querySelectorAll('.game-card, [data-apply], [data-games]')) {
      const dest = new URL(link.href);
      for (const key of ['ref', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'service']) {
        if (source.has(key)) dest.searchParams.set(key, source.get(key));
      }
      if (link.hasAttribute('data-apply')) dest.searchParams.set('from', location.pathname);
      link.href = dest.href;
    }
  }

  async function showResults(game) {
    const container = document.getElementById('game-results');
    try {
      const res = await fetch('data/spotlights.json', { cache: 'no-store' });
      const { spotlights } = await res.json();
      for (const item of spotlights) {
        if (item.enabled === false || item.consentConfirmed !== true || item.game !== game) continue;
        const link = document.createElement('a');
        link.href = 'player-spotlight.html?slug=' + encodeURIComponent(item.slug);
        link.textContent = item.playerName + ' · ' + (item.summary || item.result) + ' →';
        container.append(link);
        container.hidden = false;
      }
    } catch { /* Results are optional. */ }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const { site } = await window.__siteDataPromise;
    const game = document.body.dataset.game;
    if (game && isPageDisabled(site, 'coaching')) {
      renderPageUnavailable(document.querySelector('main'));
      return;
    }
    if (!game && isPageDisabled(site, 'home')) return;
    const heading = document.querySelector('.mast [data-page-heading]');
    if (heading) {
      const words = heading.textContent.trim().split(/\s+/);
      const accent = document.createElement('em');
      accent.textContent = words.pop();
      heading.replaceChildren(words.join(' ') + ' ', accent);
    }
    for (const panel of document.querySelectorAll('[data-art]')) {
      const url = site?.pages?.home?.[panel.dataset.art];
      if (!url) continue;
      const image = new Image();
      image.alt = '';
      image.className = 'panel-art';
      image.onload = () => panel.prepend(image);
      image.src = url;
    }
    if (game) {
      if (site?.coachingResponseTime) document.querySelector('[data-response-time]').textContent = site.coachingResponseTime;
      if (!isPageDisabled(site, 'spotlights')) showResults(game);
      document.querySelector('.site-nav a[href="coaching.html"]')?.classList.add('active');
    }
    setupLinks();
    document.getElementById('site-nav').addEventListener('click', event => {
      if (!event.target.closest('a')) return;
      event.currentTarget.classList.remove('open');
      document.getElementById('nav-toggle').setAttribute('aria-expanded', 'false');
    });
    document.getElementById('coaching-game')?.addEventListener('change', updateStatus);
    updateStatus();
    refresh();
    setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
  });
  return { updateStatus };
})();
window.CoachingPages = CoachingPages;
