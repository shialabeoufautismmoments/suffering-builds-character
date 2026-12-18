/* =============================================================================
   MATCHES -match/scrim tracker, per-hero & per-map analytics,
   and a reusable Map Playbook knowledge base.
   ============================================================================= */
const Matches = {};

const OW_MAPS = [];
const OW_ROLES = ['Tank', 'Damage', 'Support'];
const MAP_MODE = Object.create(null);
const RESULT_COLOR = { Win: 'var(--good)', Loss: 'var(--bad)', Draw: 'var(--text-muted)' };

Matches._formHeroes = [];
Matches.mapSort = 'winrate';

Matches.loadCatalog = function (catalog) {
  OW_MAPS.splice(0, OW_MAPS.length, ...(catalog?.maps || []).map(map => ({ ...map })));
  Object.keys(MAP_MODE).forEach(name => delete MAP_MODE[name]);
  Object.assign(MAP_MODE, Object.fromEntries(OW_MAPS.map(map => [map.name, map.mode])));
};

/* -- Analytics -------------------------------------------------------------- */
Matches.record = function (matches) {
  const w = matches.filter(m => m.result === 'Win').length;
  const l = matches.filter(m => m.result === 'Loss').length;
  const d = matches.filter(m => m.result === 'Draw').length;
  const decisive = w + l;
  return { w, l, d, total: matches.length, winrate: decisive ? Math.round((w / decisive) * 100) : 0 };
};

// Case-insensitive match against a canonical name list (hero/map/role names).
// Returns the canonical spelling if found, otherwise the value as typed -
// so an unrecognized value (typo, future hero, custom map) is preserved
// rather than dropped.
Matches.canonicalize = function (value, list) {
  const v = (value || '').trim();
  if (!v || !list) return v;
  return list.find(x => x.toLowerCase() === v.toLowerCase()) || v;
};

// Groups by a case-insensitive key so "tracer" / "Tracer" / "TRACER" (the
// client app's match form takes hero/map/role as free text, unlike HQ's own
// pickers) count as the same hero/map/role instead of splitting the win-rate
// stats across separate rows. Pass a canonicalList to also normalize the
// displayed spelling to match HQ's own naming.
Matches.groupStats = function (matches, keyFn, canonicalList) {
  const groups = Object.create(null);
  matches.forEach(m => {
    (keyFn(m) || []).forEach(raw => {
      const k = (raw || '').trim();
      if (!k) return;
      const display = Matches.canonicalize(k, canonicalList);
      const norm = display.toLowerCase();
      (groups[norm] ||= { display, matches: [] }).matches.push(m);
    });
  });
  return Object.values(groups).map(g => ({ key: g.display, ...Matches.record(g.matches) }))
    .sort((a, b) => b.total - a.total || b.winrate - a.winrate);
};

Matches.sortMapStats = function (rows, sortKey = Matches.mapSort) {
  const byName = (a, b) => a.key.localeCompare(b.key, undefined, { sensitivity: 'base' });
  return rows.slice().sort((a, b) => {
    if (sortKey === 'name') return byName(a, b);
    if (sortKey === 'mode') {
      const modeOrder = (a.mode || '\uffff').localeCompare(b.mode || '\uffff', undefined, { sensitivity: 'base' });
      return modeOrder || byName(a, b);
    }
    return b.winrate - a.winrate || b.total - a.total || byName(a, b);
  });
};

Matches.setMapSort = function (sortKey) {
  if (!['winrate', 'name', 'mode'].includes(sortKey)) return;
  Matches.mapSort = sortKey;
  UI.refresh();
};

Matches.mapSortControl = function () {
  return `<label class="map-sort-control"><span>Sort maps</span><select aria-label="Sort maps" onchange="Matches.setMapSort(this.value)">
    <option value="winrate" ${Matches.mapSort === 'winrate' ? 'selected' : ''}>Winrate (high to low)</option>
    <option value="name" ${Matches.mapSort === 'name' ? 'selected' : ''}>Name (A-Z)</option>
    <option value="mode" ${Matches.mapSort === 'mode' ? 'selected' : ''}>Mode (A-Z)</option>
  </select></label>`;
};

/* -- View ------------------------------------------------------------------- */
UI.renderers.matches = function (el) {
  if (UI.requireClient(el, 'Matches')) return;
  const c = activeClient();
  const useOWMaps = Mechanics.usesOverwatchProfile(c);
  const roles = Mechanics.rolesFor(c);
  const ms = clientMatches(c.id).slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt));
  const rec = Matches.record(ms);
  const heroLabel = Mechanics.termsFor(c).label;
  const byHero = Matches.groupStats(ms, m => m.heroes, Mechanics.heroesFor(c).map(h => h.name));
  const mapNames = useOWMaps ? OW_MAPS.map(x => x.name) : null;
  const byMap = Matches.sortMapStats(Matches.groupStats(ms, m => [m.map], mapNames).map(row => {
    const sample = ms.find(match => match.mode && Matches.canonicalize(match.map, mapNames).toLowerCase() === row.key.toLowerCase());
    return { ...row, mode: (useOWMaps && MAP_MODE[row.key]) || sample?.mode || '' };
  }));
  const byRole = Matches.groupStats(ms, m => [m.role], roles);

  el.innerHTML = `
    <div class="page-head">
      <div><h1>Matches</h1><div class="sub">${Mechanics.gameLabel(c)} match & scrim log for <b>${UI.escape(c.name)}</b>.</div></div>
      <div class="flex gap-sm">
        ${!useOWMaps ? '' : '<button class="btn" onclick="Matches.playbook()">Map Playbook</button>'}
        <button class="btn" onclick="Matches.bulkImport()">Bulk Import</button>
        <button class="btn btn-primary" onclick="Matches.edit()">+ Log Match</button>
      </div>
    </div>

    ${typeof Tracker !== 'undefined' ? Tracker.dashboardHtml(c) : ''}

    <div class="stat-tiles mb">
      <div class="stat-tile"><div class="label">Matches</div><div class="value">${rec.total}</div></div>
      <div class="stat-tile"><div class="label">Win Rate</div><div class="value accent">${rec.total ? rec.winrate + '%' : '-'}</div></div>
      <div class="stat-tile"><div class="label">Record (W-L-D)</div><div class="value" style="font-size:1.3rem">${rec.w}-${rec.l}-${rec.d}</div></div>
      <div class="stat-tile"><div class="label">Maps Played</div><div class="value">${byMap.length}</div></div>
    </div>

    ${ms.length ? `
    <div class="grid cols-2 mb">
      <div class="card">
        <div class="card-head"><h2>By ${heroLabel}</h2></div>
        ${Matches.statTable(byHero, heroLabel)}
      </div>
      <div class="card">
        <div class="card-head"><h2>By Map</h2>${Matches.mapSortControl()}</div>
        ${Matches.statTable(byMap, 'Map', row => row.mode || '')}
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>Match Log</h2>${byRole.length > 1 ? `<span class="muted" style="font-size:.78rem">${byRole.map(r => `${UI.escape(r.key)}: ${r.winrate}%`).join(' - ')}</span>` : ''}</div>
      <table class="data"><thead><tr><th>Date</th><th>Result</th><th>Map</th><th>${Apex.isClient(c) ? 'Class' : 'Role'}</th><th>${Mechanics.termsFor(c).plural}</th><th>Rank</th><th></th></tr></thead><tbody>
      ${ms.map(m => `<tr>
        <td class="muted">${UI.fmtDate(m.date)}${m.type && m.type !== 'Competitive' ? ` <span class="pill">${UI.escape(m.type)}</span>` : ''}${m.source === 'client-app' ? ' <span class="pill">CLIENT</span>' : ''}</td>
        <td style="color:${RESULT_COLOR[m.result]};font-weight:700">${m.result}</td>
        <td>${UI.escape(m.map || '-')}</td>
        <td>${UI.escape(m.role || '-')}</td>
        <td>${(m.heroes || []).map(UI.escape).join(', ') || '-'}</td>
        <td class="muted">${[m.rankBefore, m.rankAfter].filter(Boolean).map(UI.escape).join(' ->') || (m.sr ? UI.escape(String(m.sr)) : '-')}</td>
        <td style="white-space:nowrap"><button class="btn btn-xs btn-ghost" onclick="Matches.edit('${m.id}')">Edit</button> <button class="btn btn-xs btn-danger" onclick="Matches.remove('${m.id}')">x</button></td>
      </tr>${m.notes ? `<tr><td></td><td colspan="6" class="muted" style="font-size:.78rem;padding-top:0">${UI.escape(m.notes)}</td></tr>` : ''}`).join('')}
      </tbody></table>
    </div>`
    : UI.emptyState('-', 'No matches logged', 'Log this client\'s ranked games and scrims to track hero/map win rates.')}`;
};

Matches.statTable = function (rows, label, sub) {
  if (!rows.length) return '<div class="muted" style="font-size:.82rem">No data.</div>';
  return `<table class="data"><thead><tr><th>${label}</th><th>Games</th><th>W-L</th><th>Win%</th><th></th></tr></thead><tbody>
    ${rows.map(r => {
      const pct = r.w + r.l ? r.winrate : 0;
      const col = pct >= 55 ? 'var(--good)' : pct >= 45 ? 'var(--warn)' : 'var(--bad)';
      const detail = sub ? sub(r) : '';
      return `<tr>
        <td><b>${UI.escape(r.key)}</b>${detail ? ` <span class="muted" style="font-size:.72rem">${UI.escape(detail)}</span>` : ''}</td>
        <td>${r.total}</td><td>${r.w}-${r.l}</td>
        <td style="color:${r.w + r.l ? col : 'var(--text-dim)'};font-weight:600">${r.w + r.l ? pct + '%' : '-'}</td>
        <td style="width:80px"><div class="mech-track" style="height:6px"><div class="mech-fill" style="width:${pct}%;background:${col}"></div></div></td>
      </tr>`;
    }).join('')}</tbody></table>`;
};

/* -- Add / edit ------------------------------------------------------------- */
Matches.edit = function (id) {
  const m = id ? DB.matches.find(x => x.id === id) : null;
  const c = m ? getClient(m.clientId) : activeClient();
  const useOWMaps = Mechanics.usesOverwatchProfile(c);
  const roles = Mechanics.rolesFor(c);
  Matches._formClientId = c?.id;
  Matches._formHeroes = (m?.heroes || []).slice();
  if (!useOWMaps && Matches._formHeroes.length) {
    const names = Mechanics.heroesFor(c).map(h => h.name);
    Matches._formHeroes = Matches._formHeroes.map(name => Matches.canonicalize(name, names));
  }
  const f = (k, d = '') => UI.escape(m ? (m[k] ?? d) : d);
  const rankField = (key, placeholder) => UI.rankField('m-' + key, c, m?.[key], placeholder);

  const modes = !useOWMaps ? [] : [...new Set(OW_MAPS.map(x => x.mode))];
  const mapOpts = modes.map(mode => `<optgroup label="${mode}">${OW_MAPS.filter(x => x.mode === mode).map(x => `<option ${m && m.map === x.name ? 'selected' : ''}>${UI.escape(x.name)}</option>`).join('')}</optgroup>`).join('');

  UI.modal(`
    <div class="modal-head"><h2>${m ? 'Edit Match' : 'Log Match'}</h2><button class="close-x" onclick="UI.closeModal()">&times;</button></div>
    <div class="row">
      <label class="field"><span>Date</span><input id="m-date" type="date" value="${f('date', UI.today())}"></label>
      <label class="field"><span>Type</span><select id="m-type">${['Competitive', 'Scrim', 'Quick Play', 'Custom', 'Tournament'].map(t => `<option ${m && m.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>Result</span><select id="m-result">${['Win', 'Loss', 'Draw'].map(r => `<option ${m && m.result === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    </div>
    <div class="row">
      <label class="field"><span>${Apex.isClient(c) ? 'Class' : 'Role'}</span>${!roles
        ? `<input id="m-role" value="${f('role')}" placeholder="Optional">`
        : `<select id="m-role" onchange="Matches.renderRoleHeroes(getClient(Matches._formClientId))"><option value="">-</option>${roles.map(r => `<option ${m && m.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select>`}</label>
      <label class="field"><span>Map</span>${!useOWMaps
        ? `<input id="m-map" value="${f('map')}" placeholder="Optional">`
        : `<select id="m-map"><option value="">-</option>${mapOpts}</select>`}</label>
    </div>
    <label class="field"><span>${Mechanics.termsFor(c).plural} played</span>
      <div id="m-hero-chips" class="hero-pool" style="margin-bottom:.4rem"></div>
      <div id="m-role-heroes" class="role-quickadd" style="max-height:${!roles ? 168 : 96}px"></div>
    </label>
    <div class="row">
      <label class="field"><span>Rank before</span>${rankField('rankBefore', 'e.g. Diamond 3')}</label>
      <label class="field"><span>Rank after</span>${rankField('rankAfter', 'e.g. Diamond 2')}</label>
      <label class="field"><span>Replay code</span><input id="m-replayCode" value="${f('replayCode')}" placeholder="ABC123"></label>
    </div>
    <label class="field"><span>Enemy comp / notes</span><textarea id="m-notes" placeholder="What happened, key mistakes, matchup notes...">${f('notes')}</textarea></label>
    <div class="modal-foot">
      <button class="btn btn-ghost" onclick="UI.closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="Matches.save('${id || ''}')">${m ? 'Save' : 'Log Match'}</button>
    </div>`, { wide: true });

  Matches.renderFormHeroes();
  Matches.renderRoleHeroes(c);
};

Matches.renderRoleHeroes = function (c = activeClient()) {
  const role = Deadlock.isClient(c) ? '' : document.getElementById('m-role').value;
  const box = document.getElementById('m-role-heroes');
  const pool = Mechanics.heroesFor(c).filter(h => !role || h.role === role);
  box.innerHTML = pool.map(h => `<button type="button" class="mini-hero" value="${UI.escape(h.name)}" onclick="Matches.toggleFormHero(this.value)">${UI.escape(h.displayName || h.name)}</button>`).join('');
};
Matches.toggleFormHero = function (name) {
  const i = Matches._formHeroes.indexOf(name);
  if (i >= 0) Matches._formHeroes.splice(i, 1); else Matches._formHeroes.push(name);
  Matches.renderFormHeroes();
};
Matches.renderFormHeroes = function () {
  const box = document.getElementById('m-hero-chips');
  box.innerHTML = Matches._formHeroes.length
    ? Matches._formHeroes.map(n => `<span class="hero-chip"><span class="hero-dot" style="background:var(--accent)"></span>${UI.escape(n)}<button type="button" class="hero-x" aria-label="Remove ${UI.escape(n)}" data-hero="${UI.escape(n)}" onclick="Matches.toggleFormHero(this.dataset.hero)">x</button></span>`).join('')
    : `<span class="muted" style="font-size:.78rem">Select ${Mechanics.termsFor(getClient(Matches._formClientId)).many} below.</span>`;
};

Matches.save = function (id) {
  const match = id ? DB.matches.find(x => x.id === id) : null;
  const c = match ? getClient(match.clientId) : activeClient();
  const get = k => document.getElementById('m-' + k).value.trim();
  const map = get('map');
  const mode = !Mechanics.usesOverwatchProfile(c) ? match?.mode || '' : MAP_MODE[map] || '';
  const data = {
    date: get('date') || UI.today(), type: get('type'), result: get('result'),
    role: get('role'), map, mode, heroes: Matches._formHeroes.slice(),
    rankBefore: get('rankBefore'), rankAfter: get('rankAfter'), replayCode: get('replayCode'), notes: get('notes'),
  };
  if (id) Object.assign(match, data);
  else DB.matches.push({ id: uid(), clientId: c.id, ...data, createdAt: new Date().toISOString() });
  saveDB();
  UI.closeModal();
  UI.toast('Match logged.', 'good');
  UI.refresh();
};

Matches.remove = function (id) {
  UI.confirm('Delete this match?', () => {
    DB.matches = DB.matches.filter(x => x.id !== id);
    saveDB(); UI.toast('Match deleted.'); UI.refresh();
  });
};

/* -- Bulk import (paste from a spreadsheet) --------------------------------- */
Matches.bulkImport = function () {
  const c = activeClient();
  const plural = Mechanics.termsFor(c).plural;
  const example = Apex.isClient(c)
    ? '2026-07-10\tWin\tOlympus\tSkirmisher\tWraith\tGold II\tGold I\tWon final fight'
    : Valorant.isClient(c)
    ? '2026-07-10\tWin\tAscent\tDuelist\tJett\tGold 3\tPlatinum 1\tWon opening duel'
    : Deadlock.isClient(c)
    ? '2026-07-10\tWin\t\t\tHaze\tOracle I\tOracle II\tWon lane'
    : "2026-07-10\tWin\tKing's Row\tDamage\tTracer; Genji\tDiamond 3\tDiamond 2\tHeld off-angle well";
  UI.modal(`
    <div class="modal-head"><h2>Bulk Import Matches</h2><button class="close-x" onclick="UI.closeModal()">&times;</button></div>
    <p class="muted" style="font-size:.82rem;margin-bottom:.4rem">Paste rows copied from a spreadsheet (tab-separated) for <b>${UI.escape(c.name)}</b>. One match per line, columns in order:</p>
    <p class="muted" style="font-size:.76rem;margin-bottom:.4rem"><code>Date&#9;Result&#9;Map&#9;${Apex.isClient(c) ? 'Class' : 'Role'}&#9;${plural}&#9;Rank Before&#9;Rank After&#9;Notes</code></p>
    <p class="muted" style="font-size:.76rem;margin-bottom:.8rem">Date is YYYY-MM-DD (defaults to today if blank). Result accepts Win/Loss/Draw or W/L/D. ${plural} are semicolon-separated within their column. Trailing columns can be left off.</p>
    <textarea id="m-bulk-text" style="min-height:220px;font-family:monospace;font-size:.82rem" oninput="Matches.bulkPreview()" placeholder="${UI.escape(example)}"></textarea>
    <div id="m-bulk-preview" class="muted" style="font-size:.78rem;margin-top:.5rem">&nbsp;</div>
    <div class="modal-foot">
      <button class="btn btn-ghost" onclick="UI.closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="Matches.bulkSave()">Import Matches</button>
    </div>`, { wide: true });
};

Matches.parseBulkLine = function (line) {
  const cols = line.split('\t').map(x => x.trim());
  if (!cols.some(Boolean)) return null;
  const [date, resultRaw, mapRaw, roleRaw, heroesRaw, rankBefore, rankAfter, notes] = cols;
  const resultMap = { W: 'Win', L: 'Loss', D: 'Draw', WIN: 'Win', LOSS: 'Loss', DRAW: 'Draw' };
  const result = resultMap[(resultRaw || '').toUpperCase()] || 'Win';
  const c = activeClient();
  const useOWMaps = Mechanics.usesOverwatchProfile(c);
  const roles = Mechanics.rolesFor(c);
  const map = Matches.canonicalize(mapRaw, useOWMaps ? OW_MAPS.map(x => x.name) : null);
  const role = Matches.canonicalize(roleRaw, roles);
  const normalizeRank = Mechanics.catalogFor(c)?.canonicalRank || (value => value);
  const heroList = Mechanics.heroesFor(c).map(h => h.name);
  const heroes = (heroesRaw || '').split(';').map(h => Matches.canonicalize(h, heroList)).filter(Boolean);
  return {
    date: date || UI.today(), type: 'Competitive', result, role, map,
    mode: useOWMaps ? MAP_MODE[map] || '' : '', heroes,
    rankBefore: normalizeRank(rankBefore || ''),
    rankAfter: normalizeRank(rankAfter || ''),
    replayCode: '', notes: notes || '',
  };
};

Matches.bulkPreview = function () {
  const lines = document.getElementById('m-bulk-text').value.split('\n').filter(l => l.trim());
  const parsed = lines.map(Matches.parseBulkLine).filter(Boolean);
  document.getElementById('m-bulk-preview').textContent = lines.length
    ? `${parsed.length} match${parsed.length === 1 ? '' : 'es'} ready to import.` : ' ';
};

Matches.bulkSave = function () {
  const lines = document.getElementById('m-bulk-text').value.split('\n').filter(l => l.trim());
  const parsed = lines.map(Matches.parseBulkLine).filter(Boolean);
  if (!parsed.length) { UI.toast('No valid rows to import.', 'bad'); return; }
  const clientId = activeClient().id, now = new Date().toISOString();
  parsed.forEach(data => DB.matches.push({ id: uid(), clientId, ...data, createdAt: now }));
  saveDB();
  UI.closeModal();
  UI.toast(`Imported ${parsed.length} match${parsed.length === 1 ? '' : 'es'}.`, 'good');
  UI.refresh();
};

/* -- Map Playbook (shared knowledge base) ----------------------------------- */
Matches.playbook = function () {
  const modes = [...new Set(OW_MAPS.map(x => x.mode))];
  UI.modal(`
    <div class="modal-head"><h2>Map Playbook</h2><button class="close-x" onclick="UI.closeModal()">&times;</button></div>
    <p class="muted" style="font-size:.82rem;margin-bottom:.8rem">Reusable per-map notes (setups, choke points, ult timings). Shared across all your clients.</p>
    <div style="max-height:60vh;overflow-y:auto">
    ${modes.map(mode => `
      <h3 style="font-size:.82rem;color:var(--accent);text-transform:uppercase;letter-spacing:.04em;margin:.8rem 0 .4rem">${mode}</h3>
      ${OW_MAPS.filter(x => x.mode === mode).map(x => {
        const v = (DB.playbook[x.name] || {}).notes || '';
        return `<label class="field" style="margin-bottom:.6rem"><span>${UI.escape(x.name)}</span>
          <textarea style="min-height:48px" placeholder="Notes for ${UI.escape(x.name)}..." onblur="Matches.savePlaybook('${UI.attr(x.name)}', this.value)">${UI.escape(v)}</textarea></label>`;
      }).join('')}
    `).join('')}
    </div>
    <div class="modal-foot"><button class="btn btn-primary" onclick="UI.closeModal()">Done</button></div>`, { wide: true });
};
Matches.savePlaybook = function (map, notes) {
  notes = notes.trim();
  if (notes) DB.playbook[map] = { notes }; else delete DB.playbook[map];
  saveDB();
};


