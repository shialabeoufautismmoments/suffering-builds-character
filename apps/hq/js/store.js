/* =============================================================================
   STORE -persistent application state
   ============================================================================= */
const DB = {
  clients: [],          // [{ id, name, coachId, coachIds, game, rank, avatar, trackerStats, trackerHistory:[], monthlyReports:{}, developmentPlans:[], ... }]
  scenarios: {},        // { [name]: { category, subcategory, movement, antiMovement, note } } -shared scenario library
  playlists: [],        // [{ id, clientId, name, scenarios:[{name, reps}], notes, createdAt }]
  vods: [],             // [{ id, clientId, title, reviewStatus, platform, videoId, url, date, scenario, summary, notes:[{id,t,text,tag,severity}], createdAt }]
  matches: [],          // [{ id, clientId, date, type, role, map, mode, heroes:[name], result, rankBefore, rankAfter, sr, enemyComp, replayCode, notes, createdAt }]
  discordMatchUndoLog: [], // Recoverable snapshots of matches removed through Discord
  sessions: [],         // [{ id, clientId, coachId, date, durationMin, prepMinutes, topics, notes, homework:[{id,text,type,dueDate,done}], createdAt }]
  feedback: [],         // [{ id, clientId, sessionId, rating, privateNote, issue, testimonialAllowed, status, createdAt }]
  teams: [],            // [{ id, name, clientIds, coachIds, goals, scrims, mapPool, compositions, ... }]
  referrals: [],        // [{ id, leadId, referrerClientId, referredClientId, status, rewardLabel, ... }]
  playbook: {},         // { [mapName]: { notes } } -reusable OW map knowledge base, shared across clients
  leads: [],            // [{ id, discord, name, game, rank, contactDate, notes, createdAt }] -prospective-client waitlist
  benchmarks: [],       // [{ id, name, ranks:[name], scenarios:[{id,name,metric,thresholds:[value]}], createdAt }] -coach-defined benchmarks
  scheduled: [],        // [{ id, clientId, coachId, date, time, notes, done, recurId, source, calUid, startAt, timeZone, guestName, leadId }] -upcoming coaching sessions
  reminders: [],        // [{ id, clientId, text, dueDate, done, createdAt }] -coach follow-ups
  packageTemplates: [], // [{ id, name, total, price, description, createdAt }] -reusable across clients
  coaches: [],          // [{ id, name, role, color, discord, discordId, calLink, publicCoachId }] -shared team profiles
  cloud: { revision: 0, updatedAt: null },
  settings: {},         // { businessName, accent, updateUrl }
  activeClientId: null,
};

const SCENARIO_CATS = {
  Clicking: ['Static', 'Pokeball', 'Dynamic', 'Linear'],
  Tracking: ['Precise', 'Smoothness', 'Control', 'Reactive', 'Raw Reactive'],
  Switching: ['Stability', 'Evasive', 'Speed'],
};

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

async function loadDB() {
  try {
    const raw = await window.api.loadStore();
    if (raw) {
      const parsed = JSON.parse(raw);
      Object.assign(DB, parsed);
      // Backfill any missing top-level keys from older saves.
      DB.clients ||= []; DB.scenarios ||= {}; DB.playlists ||= []; DB.vods ||= [];
      DB.matches ||= []; DB.discordMatchUndoLog ||= []; DB.sessions ||= []; DB.feedback ||= []; DB.teams ||= []; DB.referrals ||= []; DB.playbook ||= {}; DB.leads ||= [];
      const removedMatchIds = new Set(DB.discordMatchUndoLog.map(entry => entry.match && entry.match.id).filter(Boolean));
      DB.matches = DB.matches.filter(match => !removedMatchIds.has(match.id));
      DB.benchmarks ||= []; DB.scheduled ||= []; DB.reminders ||= []; DB.packageTemplates ||= []; DB.settings ||= {};
      DB.coaches ||= []; DB.cloud ||= { revision: 0, updatedAt: null };
    }
  } catch (e) { console.error('loadDB failed', e); }
}

let _saveTimer = null;
function saveDB() {
  DB.cloud ||= { revision: 0, updatedAt: null };
  DB.cloud.localUpdatedAt = new Date().toISOString();
  // Mark the edit now, so a sync already in progress cannot replace it.
  if (typeof Sync !== 'undefined') Sync.dirty = true;
  const coachId = typeof Access !== 'undefined' ? Access.currentCoachId : null;
  if (coachId) {
    // Client and session editors handle their own assignments. An unrelated
    // save must not change reminder recipients or credit for past sessions.
    ['playlists', 'vods', 'matches', 'feedback', 'teams', 'referrals', 'leads', 'benchmarks', 'reminders', 'packageTemplates'].forEach(key => {
      (DB[key] || []).forEach(item => {
        if (!item.coachId) item.coachId = coachId;
      });
    });
  }
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    window.api.saveStore(JSON.stringify(DB))
      .then(ok => { if (ok && typeof Sync !== 'undefined' && Sync.onLocalSave) Sync.onLocalSave(); })
      .catch(e => console.error('saveDB failed', e));
  }, 250);
}

/* -- Accessors -------------------------------------------------------------- */
function activeClient() { return DB.clients.find(c => c.id === DB.activeClientId) || null; }
function getClient(id) { return DB.clients.find(c => c.id === id) || null; }
// Keep the primary coach first, including on older profiles with only coachId.
function clientCoachIds(client) {
  const ids = Array.isArray(client?.coachIds) ? client.coachIds : [];
  return [...new Set([client?.coachId, ...ids].filter(Boolean))];
}
function clientIsArchived(client) { return !!(client && client.archivedAt); }
function activeClients() { return DB.clients.filter(client => !clientIsArchived(client)); }
function selectableClients(includeId = '') {
  const roster = activeClients();
  const included = includeId && getClient(includeId);
  return included && clientIsArchived(included) ? [included, ...roster] : roster;
}
function clientPlaylists(id) { return DB.playlists.filter(p => p.clientId === id); }
function clientVods(id) { return DB.vods.filter(v => v.clientId === id); }
function clientMatches(id) { return DB.matches.filter(m => m.clientId === id); }
function clientSessions(id) { return DB.sessions.filter(s => s.clientId === id); }

function ensureScenario(name) {
  if (!DB.scenarios[name]) {
    DB.scenarios[name] = { category: '', subcategory: '', movement: false, antiMovement: false, note: '' };
  }
  return DB.scenarios[name];
}


