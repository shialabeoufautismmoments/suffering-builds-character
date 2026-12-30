import { COACHING_FOCUSES, canPreferCoach, coachSupportsFocus, coachingPreset } from '../../apps/shared/coaching-focus.mjs';
import { matchingPackages, oneTimeCharge } from '../../apps/shared/coaching-packages.mjs';
import { catalogPromise } from '../../js/coaching-catalog.js';
import { OPENING_LABELS, currentOpenings, openingState, refreshOpenings } from './openings.js';
import { askRow, loadServices, serviceRow, sessionTable } from './ui.js';

// Shared by the homepage, the game pages and links into the booking form.
const CoachingPages = (() => {
  let catalog = [];
  let requestedCoach = new URLSearchParams(location.search).get('coach');

  function coachLabel(coach, game) {
    if (coach.id !== 'psev') return coach.name;
    return coach.name + (game === 'Overwatch' ? ' · Either focus or both' : ' · Mechanics only');
  }

  function updateCoachPicker(game, focus) {
    const picker = document.getElementById('coaching-coach');
    if (!picker) return;
    const openings = currentOpenings();
    const isDuo = picker.form.elements.service.value === 'Coaching duo';
    const choices = isDuo ? [] : openings?.coaches.filter(c => canPreferCoach(openings, c.id, game, focus, catalog)) || [];
    const oldChoices = [...picker.options].map(option => option.value).join(",");
    const selected = picker.dataset.game === game ? picker.value : '';
    picker.dataset.game = game;
    if (picker.options.length !== choices.length + 1 || choices.some((coach, i) =>
      picker.options[i + 1].value !== coach.id || picker.options[i + 1].text !== coachLabel(coach, game))) {
      picker.replaceChildren(new Option('Help me choose', ''), ...choices.map(c => new Option(coachLabel(c, game), c.id)));
    }
    picker.disabled = !choices.length;
    document.getElementById('coaching-coach-field').hidden = picker.disabled;
    picker.value = choices.some(c => c.id === selected) ? selected : '';
    // Only preselect a linked coach once, if eligible for this game and focus.
    if (game && openings && requestedCoach) {
      if (!selected && choices.some(c => c.id === requestedCoach)) {
        picker.value = requestedCoach;
        picker.dispatchEvent(new Event('change'));
      }
      requestedCoach = null;
    }
    if (oldChoices !== [...picker.options].map(option => option.value).join(",")) {
      picker.form.dispatchEvent(new Event("coach-options"));
    }
    if (!isDuo && selected && !picker.value && coachSupportsFocus(selected, game, focus)) {
      picker.form.dispatchEvent(new Event('coach-unavailable'));
    }
  }

  function canBook(params) {
    const openings = currentOpenings();
    const { game, focus, service } = coachingPreset(params);
    return (focus ? [focus] : COACHING_FOCUSES).some(coachingFocus => {
      const availableCoachIds = openings?.coaches.map(c => c.id)
        .filter(id => canPreferCoach(openings, id, game, coachingFocus, catalog)) || [];
      return (service ? [service] : ['Individual coaching', 'Coaching duo']).some(service =>
        matchingPackages(catalog, { service, game, coachingFocus, availableCoachIds }).some(oneTimeCharge));
    });
  }

  function updateStatus() {
    const openings = currentOpenings();
    const field = document.getElementById('application-opening');
    if (field) {
      const focus = document.getElementById('coaching-focus')?.value;
      const selection = document.getElementById('coaching-game').value;
      const game = selection === 'Other' ? document.getElementById('coaching-other').value.trim() : selection;
      const state = openingState(openings?.entries.filter(item => item.game === game &&
        (!focus || coachSupportsFocus(item.coach, item.game, focus))) || []);
      field.hidden = !document.querySelector(`.game-card [data-availability="${CSS.escape(game)}"]`);
      field.dataset.state = state;
      field.textContent = OPENING_LABELS[state];
      updateCoachPicker(game, focus);
    }
    const roster = document.getElementById('available-coaches');
    if (!roster) return;
    const entries = openings?.entries.filter(item => item.game === document.body.dataset.game) || [];
    roster.replaceChildren();
    for (const entry of entries) {
      const coach = openings.coaches.find(c => c.id === entry.coach);
      if (!coach) continue;
      const li = document.createElement('li');
      li.textContent = coachLabel(coach, entry.game) + ' · ' + OPENING_LABELS[entry.status];
      roster.append(li);
    }
    const state = openingState(entries);
    for (const button of document.querySelectorAll('[data-apply]')) {
      const params = new URL(button.href).searchParams;
      const focus = params.get('focus');
      button.dataset.defaultLabel ||= button.textContent;
      button.textContent = state === 'waitlist' ? (focus ? `Join the waitlist for ${focus}` : 'Join the waitlist')
        : canBook(params) ? button.dataset.defaultLabel
        : focus ? `Ask about ${focus}` : 'Ask about a session';
    }
  }

  function setupLinks() {
    const source = new URLSearchParams(location.search);
    for (const link of document.querySelectorAll('.game-card, [data-apply], [data-games]')) {
      const dest = new URL(link.href);
      for (const key of ['ref', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
        if (source.has(key)) dest.searchParams.set(key, source.get(key));
      }
      if (link.hasAttribute('data-apply')) dest.searchParams.set('from', location.pathname);
      link.href = dest.href;
    }
  }

  // The sessions that cover this game. A game without any still shows how to ask for one.
  async function showSessions(game) {
    const container = document.getElementById('game-sessions');
    try {
      const { services } = await loadServices();
      const rows = services.filter(service => service.games.includes(game)).map(serviceRow);
      rows.push(askRow(rows.length ? 'Something else' : `${game} coaching`, 'Tell us what you want to work on. We’ll confirm the price with you on Discord.',
        `index.html?${new URLSearchParams({ game })}#coaching-intake`));
      container.innerHTML = sessionTable(rows);
    } catch { container.closest('.box').hidden = true; }
  }

  async function showResults(game) {
    const container = document.getElementById('game-results');
    try {
      const res = await fetch('../data/spotlights.json', { cache: 'no-store' });
      const { spotlights } = await res.json();
      const list = container.querySelector('ul');
      for (const item of spotlights) {
        if (item.enabled === false || item.consentConfirmed !== true || item.game !== game) continue;
        const row = document.createElement('li');
        const link = document.createElement('a');
        const text = document.createElement('span');
        link.href = 'player-spotlight.html?slug=' + encodeURIComponent(item.slug);
        link.textContent = item.playerName;
        text.append(link, ' · ' + (item.summary || item.result));
        row.append(text);
        list.append(row);
        container.hidden = false;
      }
    } catch { /* Results are optional. */ }
  }

  async function loadGameCopy(site) {
    const mast = document.querySelector('.game-mast');
    try {
      const response = await fetch('../data/game-' + mast.dataset.art + '.json', { cache: 'no-store' });
      if (!response.ok) return;
      const copy = await response.json();
      const text = value => typeof value === 'string' ? value.trim() : '';
      const fields = {
        heading: '.game-mast h1', intro: '.game-mast .intro', reviewTitle: '.game-review h2',
        availabilityTitle: '.open-panel h2', bringTitle: '.open-panel h3',
        bring: '.open-panel h3 + p', practiceTitle: '.practice h2',
        practice: '.practice p', resultsTitle: '.game-results h2',
      };
      for (const [key, selector] of Object.entries(fields)) {
        if (text(copy[key])) document.querySelector(selector).textContent = text(copy[key]);
      }
      if (text(copy.followUp)) {
        const replyTime = site?.coachingResponseTime || document.querySelector('[data-response-time]').textContent;
        document.querySelector('.open-panel .follow-up').textContent = copy.followUp.replaceAll('{responseTime}', () => replyTime);
      }
      const rows = [...document.querySelectorAll('.focus-row')];
      const topics = Array.isArray(copy.topics) ? copy.topics.filter(t => text(t?.title) && text(t.description)) : [];
      if (!topics.length) return;
      const replacements = topics.map(topic => {
        const row = rows[0].cloneNode(true);
        row.querySelector('h3').textContent = topic.title;
        row.querySelector('p').textContent = topic.description;
        return row;
      });
      rows[0].before(...replacements);
      rows.forEach(row => row.remove());
    } catch { /* Keep the original game page when published copy is unavailable. */ }
  }

  document.addEventListener('openings', updateStatus);

  document.addEventListener('DOMContentLoaded', async () => {
    const { site } = await window.__siteDataPromise;
    const game = document.body.dataset.game;
    if (game && isPageDisabled(site, 'coaching')) {
      renderPageUnavailable(document.querySelector('main'));
      return;
    }
    if (!game && isPageDisabled(site, 'home')) return;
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
      loadGameCopy(site);
      showSessions(game);
      catalogPromise.then(items => { catalog = items || []; updateStatus(); });
      if (!isPageDisabled(site, 'spotlights')) showResults(game);
    }
    setupLinks();
    updateStatus();
    refreshOpenings();
    setInterval(refreshOpenings, 60000);
    document.addEventListener('visibilitychange', refreshOpenings);
    window.addEventListener('pageshow', event => { if (event.persisted) refreshOpenings(); });
  });
  return {
    updateStatus, refresh: refreshOpenings, takesPayments: () => currentOpenings()?.payments === true,
    setCatalog(items) { catalog = items; },
    // A coach named by a Book button elsewhere on the page.
    requestCoach(id) { requestedCoach = id; },
  };
})();
window.CoachingPages = CoachingPages;
