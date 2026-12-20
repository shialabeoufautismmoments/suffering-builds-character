/* =============================================================================
   COACHES -team profiles, assignment overview, and current-user switching
   ============================================================================= */
const Coaches = {};

Coaches.parseDiscordId = function (value) {
  if (typeof value !== 'string') return '';
  const id = value.trim().replace(/^<@!?(\d{17,20})>$/, '$1');
  return /^\d{17,20}$/.test(id) ? id : '';
};

// Older profiles used one free-form Discord field. An explicitly cleared ID opts out.
Coaches.discordIdFor = coach => Coaches.parseDiscordId(coach?.discordId ?? coach?.discord);

Coaches.discordIdField = function (id, coach) {
  return `<label class="field"><span>Discord user ID (optional)</span>
    <input id="${id}" inputmode="numeric" autocomplete="off" value="${Coaches.discordIdFor(coach)}" placeholder="17–20 digits" oninput="this.setCustomValidity('')">
    <small class="muted">Enable Developer Mode in Discord, then choose Copy User ID on the coach’s profile. Leave blank to turn off session DMs.</small>
  </label>`;
};

Coaches.readDiscordId = function (id) {
  const input = document.getElementById(id);
  const value = input.value.trim();
  const discordId = Coaches.parseDiscordId(value);
  if (value && !discordId) {
    input.setCustomValidity('Enter a 17–20 digit Discord user ID or a user mention, or leave this field blank.');
    input.reportValidity();
    return null;
  }
  return discordId;
};

Coaches.currency = value => Number(value || 0).toLocaleString('en-CA', {
  style: 'currency', currency: (DB.settings && DB.settings.currency) || 'CAD',
  maximumFractionDigits: 0,
});

Coaches.forSession = function (session) {
  const [assigned] = clientCoachIds(getClient(session.clientId));
  return DB.coaches.find(coach => coach.id === session.coachId) || DB.coaches.find(coach => coach.id === assigned);
};

Coaches.metrics = function (coach) {
  const assignedClients = DB.clients.filter(client => clientCoachIds(client).includes(coach.id));
  const clients = assignedClients.filter(client => !clientIsArchived(client));
  // Shared clients appear on each roster. Count each package and logged session once.
  const primaryClients = assignedClients.filter(client => clientCoachIds(client)[0] === coach.id);
  const primaryIds = new Set(primaryClients.map(client => client.id));
  const sessions = DB.sessions.filter(session => session.coachId ? session.coachId === coach.id : primaryIds.has(session.clientId));
  const upcoming = DB.scheduled.filter(item => !item.done && !item.cancelled && !item.hidden && item.date >= UI.today()
    && !clientIsArchived(getClient(item.clientId)) && Coaches.forSession(item)?.id === coach.id);
  const packages = primaryClients.flatMap(client => client.packages || []);
  const collected = packages.filter(pkg => pkg.paid).reduce((sum, pkg) => sum + Number(pkg.price || 0), 0);
  const outstanding = packages.filter(pkg => !pkg.paid).reduce((sum, pkg) => sum + Number(pkg.price || 0), 0);
  return { clients, sessions, upcoming, collected, outstanding };
};

/* -- Online booking ---------------------------------------------------------- */
// Coaches that applicants can pick on the website: [{ id, name }].
Coaches.publicCoaches = null;
Coaches.loadBooking = async function () {
  if (Coaches.publicCoaches || !Cal.isRemote()) return;
  Coaches.publicCoaches = [];
  try {
    const [openings, status] = await Promise.all([window.api.coachingOpenings(), window.api.coachCalStatus()]);
    Coaches.publicCoaches = openings.coaches;
    Cal.connections = status.connections;
    if (UI.currentView === 'coaches') UI.refresh();
  } catch (error) {
    Coaches.publicCoaches = null;
    UI.toast(error.message || 'Could not load Cal.com status.', 'bad');
  }
};

// Match by name until someone saves a choice, as the server does.
Coaches.publicId = function (coach) {
  if (!coach) return '';
  if (coach.publicCoachId !== undefined) return coach.publicCoachId;
  const name = String(coach.name || '').trim().toLowerCase();
  return ((Coaches.publicCoaches || []).find(item => item.name.trim().toLowerCase() === name) || {}).id || '';
};

Coaches.connectionText = function (id) {
  const connection = Cal.connections[id];
  if (!connection) return 'Schedule sync is off. Add an API key to turn it on.';
  if (connection.error) return connection.error;
  return `Schedule synced${connection.account ? ` from ${connection.account}` : ''}${connection.syncedAt ? `, ${UI.fmtDateTime(connection.syncedAt)}` : ''}.`;
};

Coaches.bookingHtml = function (coach) {
  if (!Cal.isRemote()) return '';
  const form = (Coaches.publicCoaches || []).find(item => item.id === Coaches.publicId(coach));
  const link = !coach.calLink ? 'No Cal.com link yet.'
    : `${coach.calLink.replace('https://', '')} · ${form ? `Players who book ${form.name} go here` : 'Not on the booking form'}`;
  return `<div class="coach-client-list"><span>Online booking</span>
    <p>${UI.escape(link)}<br>${UI.escape(Coaches.connectionText(coach.id))}</p></div>`;
};

Coaches.disconnect = function (id) {
  UI.confirm('Stop syncing this coach\'s Cal.com bookings? Sessions already in the schedule stay there.', async () => {
    try {
      await Cal.disconnect(id);
      UI.toast('Cal.com disconnected.', 'good');
      UI.refresh();
    } catch (error) {
      UI.toast(error.message || 'Could not disconnect Cal.com.', 'bad');
    }
  }, { yes: 'Disconnect' });
};

Coaches.render = function (el) {
  Coaches.loadBooking();
  const coaches = DB.coaches || [];
  const allMetrics = coaches.map(Coaches.metrics);
  const totalRevenue = allMetrics.reduce((sum, item) => sum + item.collected, 0);
  const roster = activeClients();
  const assigned = roster.filter(client => clientCoachIds(client).length).length;
  el.innerHTML = `<div class="page-head">
    <div><div class="kicker">TEAM WORKSPACE</div><h1>Coaches</h1><div class="sub">Manage profiles, assignments, workload, and who is currently using the program.</div></div>
    <button class="btn btn-primary" onclick="Coaches.edit()">+ Add coach</button>
  </div>
  <div class="stat-tiles coach-team-stats">
    <div class="stat-tile"><div class="label">Coaches</div><div class="value">${coaches.length}</div><small>team profiles</small></div>
    <div class="stat-tile"><div class="label">Assigned clients</div><div class="value">${assigned}</div><small>${roster.length - assigned} unassigned</small></div>
    <div class="stat-tile"><div class="label">Upcoming sessions</div><div class="value">${allMetrics.reduce((sum, item) => sum + item.upcoming.length, 0)}</div><small>across the team</small></div>
    <div class="stat-tile"><div class="label">Collected revenue</div><div class="value accent">${Coaches.currency(totalRevenue)}</div><small>by primary coach</small></div>
  </div>
  <div class="coach-team-grid">
    ${coaches.map((coach, index) => Coaches.card(coach, allMetrics[index])).join('')}
    ${!coaches.length ? UI.emptyState('TEAM', 'No coach profiles', 'Add the first coach to begin assigning clients and activity.') : ''}
  </div>`;
};

Coaches.card = function (coach, metrics) {
  const current = coach.id === Access.currentCoachId;
  const clientNames = metrics.clients.slice(0, 4).map(client => UI.escape(client.name));
  return `<article class="coach-team-card ${current ? 'current' : ''}">
    <div class="coach-team-head">
      <span class="coach-avatar" style="--coach-color:${UI.escape(coach.color || '#e8833a')}">${UI.escape(Access.initials(coach.name))}</span>
      <div><h2>${UI.escape(coach.name)}</h2><p>${UI.escape(coach.role || 'Coach')}${Coaches.discordIdFor(coach) ? ' · Discord linked' : ''}</p></div>
      ${current ? '<span class="pill good">CURRENT</span>' : ''}
    </div>
    <div class="coach-team-metrics">
      <div><b>${metrics.clients.length}</b><span>Clients</span></div>
      <div><b>${metrics.sessions.length}</b><span>Sessions</span></div>
      <div><b>${metrics.upcoming.length}</b><span>Upcoming</span></div>
      <div><b>${Coaches.currency(metrics.collected)}</b><span>Collected</span></div>
    </div>
    <div class="coach-client-list">
      <span>Assigned roster</span>
      <p>${clientNames.length ? clientNames.join(' · ') + (metrics.clients.length > 4 ? ` · +${metrics.clients.length - 4}` : '') : 'No clients assigned yet'}</p>
    </div>
    ${Coaches.bookingHtml(coach)}
    ${metrics.outstanding ? `<div class="coach-outstanding">${Coaches.currency(metrics.outstanding)} outstanding</div>` : ''}
    <div class="coach-team-actions">
      ${current ? '<button class="btn btn-sm btn-primary" disabled>Currently using</button>' : `<button class="btn btn-sm btn-primary" onclick="Coaches.use('${coach.id}')">Switch to coach</button>`}
      <button class="btn btn-sm" onclick="Coaches.edit('${coach.id}')">Edit</button>
      <button class="btn btn-sm btn-ghost" onclick="Coaches.showClients('${coach.id}')">View clients</button>
      <button class="btn btn-sm btn-danger" onclick="Coaches.remove('${coach.id}')">Remove</button>
    </div>
  </article>`;
};

Coaches.edit = function (id = '') {
  const coach = (DB.coaches || []).find(item => item.id === id);
  const color = coach && coach.color || ['#e8833a', '#55c2ff', '#72d99f', '#c395ff', '#ff7b72'][DB.coaches.length % 5];
  UI.modal(`<div class="modal-head"><h2>${coach ? 'Edit coach' : 'Add coach'}</h2><button class="close-x" onclick="UI.closeModal()">&times;</button></div>
    <div class="coach-edit-preview"><span class="coach-avatar" id="coach-edit-avatar" style="--coach-color:${color}">${UI.escape(Access.initials(coach && coach.name || 'New'))}</span><div><b>${UI.escape(coach && coach.name || 'New coach')}</b><p class="muted">Shared team profile</p></div></div>
    <label class="field"><span>Name</span><input id="coach-name" value="${UI.escape(coach && coach.name || '')}" oninput="Coaches.preview()" placeholder="Coach name"></label>
    <label class="field"><span>Role or specialty</span><input id="coach-role" value="${UI.escape(coach && coach.role || '')}" placeholder="Head coach, tracking specialist..."></label>
    <div class="row">
      <label class="field"><span>Email (optional)</span><input id="coach-email" type="email" value="${UI.escape(coach && coach.email || '')}"></label>
      <label class="field"><span>Discord username (optional)</span><input id="coach-discord" value="${UI.escape(coach && coach.discord || '')}"></label>
    </div>
    ${Coaches.discordIdField('coach-discord-id', coach)}
    <label class="field"><span>Profile colour</span><input id="coach-color" type="color" value="${UI.escape(color)}" oninput="Coaches.preview()"></label>
    ${Cal.isRemote() ? `<div class="divider"></div>
    <h3 style="font-size:.92rem;margin-bottom:.5rem">Online booking (Cal.com)</h3>
    <div class="row">
      <label class="field"><span>Booking link</span><input id="coach-calLink" value="${UI.escape(coach && coach.calLink || '')}" placeholder="cal.com/your-name/coaching"></label>
      ${(Coaches.publicCoaches || []).length ? `<label class="field"><span>Coach on the request form</span><select id="coach-publicCoachId">
        <option value="">Not on the form</option>
        ${Coaches.publicCoaches.map(item => `<option value="${UI.escape(item.id)}" ${item.id === Coaches.publicId(coach) ? 'selected' : ''}>${UI.escape(item.name)}</option>`).join('')}
      </select></label>` : ''}
    </div>
    <label class="field"><span>API key for schedule sync</span><input id="coach-calKey" type="password" autocomplete="new-password" placeholder="${Cal.connections[id] ? 'Saved. Paste a new key to replace it' : 'cal_live_...'}"></label>
    <p class="muted" style="font-size:.76rem;margin-top:-.2rem">${id ? UI.escape(Coaches.connectionText(id)) + ' ' : ''}Create a key in Cal.com under Settings, Developer, API keys. It is stored on the server and never shown again.
      ${Cal.connections[id] ? `<button class="btn btn-xs btn-ghost" type="button" onclick="Coaches.disconnect('${id}')">Disconnect</button>` : ''}</p>` : ''}
    <div class="modal-foot"><button class="btn btn-ghost" onclick="UI.closeModal()">Cancel</button><button class="btn btn-primary" id="coach-save" onclick="Coaches.save('${id}')">${coach ? 'Save changes' : 'Add coach'}</button></div>`);
};

Coaches.preview = function () {
  const avatar = document.getElementById('coach-edit-avatar');
  if (!avatar) return;
  avatar.textContent = Access.initials(document.getElementById('coach-name').value || 'New');
  avatar.style.setProperty('--coach-color', document.getElementById('coach-color').value);
};

Coaches.save = async function (id = '') {
  const name = document.getElementById('coach-name').value.trim();
  if (!name) return UI.toast('Coach name is required.', 'bad');
  const discordId = Coaches.readDiscordId('coach-discord-id');
  if (discordId === null) return;
  const linkField = document.getElementById('coach-calLink');
  const publicField = document.getElementById('coach-publicCoachId');
  const apiKey = (document.getElementById('coach-calKey') || { value: '' }).value.trim();
  const calLink = linkField ? Cal.bookingUrl(linkField.value) : '';
  if (linkField && linkField.value.trim() && !calLink) {
    return UI.toast('Use a public Cal.com link, such as cal.com/your-name/coaching.', 'bad');
  }
  const taken = publicField && publicField.value && DB.coaches.find(item => item.id !== id && Coaches.publicId(item) === publicField.value);
  if (taken) return UI.toast(`${taken.name} is already set as that coach on the request form.`, 'bad');
  const data = {
    name,
    role: document.getElementById('coach-role').value.trim(),
    email: document.getElementById('coach-email').value.trim(),
    discord: document.getElementById('coach-discord').value.trim(),
    discordId,
    color: document.getElementById('coach-color').value,
    ...(linkField ? { calLink } : {}),
    ...(publicField ? { publicCoachId: publicField.value } : {}),
    updatedAt: new Date().toISOString(),
  };
  const coachId = id || uid();
  if (id) Object.assign(DB.coaches.find(item => item.id === id), data);
  else {
    const coach = { id: coachId, ...data, createdAt: new Date().toISOString() };
    DB.coaches.push(coach);
    if (!Access.currentCoachId) Access.currentCoachId = coach.id;
  }
  saveDB();
  Access.updateNav();
  if (apiKey) {
    const button = document.getElementById('coach-save');
    button.disabled = true;
    button.textContent = 'Connecting...';
    try {
      await Cal.connect(coachId, apiKey);
    } catch (error) {
      UI.toast(`Profile saved, but the schedule isn't connected. ${error.message}`, 'bad');
      Coaches.edit(coachId);
      return;
    }
  }
  UI.closeModal();
  UI.toast(apiKey ? 'Coach profile saved and schedule connected.' : 'Coach profile saved.', 'good');
  UI.refresh();
};

Coaches.use = function (id) {
  Access.selectCoach(id);
  App.nav('coaches');
};

Coaches.showClients = function (id) {
  const assigned = activeClients().filter(client => clientCoachIds(client).includes(id));
  UI.modal(`<div class="modal-head"><h2>${UI.escape((DB.coaches.find(coach => coach.id === id) || {}).name || 'Coach')} - Clients</h2><button class="close-x" onclick="UI.closeModal()">&times;</button></div>
    ${assigned.length ? assigned.map(client => `<button class="coach-assigned-client" onclick="UI.closeModal();Clients.setActive('${client.id}');App.nav('dashboard')"><span class="avatar">${UI.escape(UI.initials(client.name))}</span><span><b>${UI.escape(client.name)}</b><small>${UI.escape(client.game || '')} · ${UI.escape(client.rank || 'Unranked')}</small></span></button>`).join('') : UI.emptyState('—', 'No assigned clients', 'Assign this coach from any client profile.')}
    <div class="modal-foot"><button class="btn btn-ghost" onclick="UI.closeModal()">Close</button></div>`);
};

Coaches.remove = function (id) {
  const coach = DB.coaches.find(item => item.id === id);
  if (!coach) return;
  if (DB.coaches.length <= 1) return UI.toast('Keep at least one coach profile.', 'bad');
  const replacement = DB.coaches.find(item => item.id !== id);
  const assignedClients = () => DB.clients.filter(client => clientCoachIds(client).includes(id));
  const retained = client => clientCoachIds(client).filter(coachId => coachId !== id && DB.coaches.some(item => item.id === coachId));
  const assigned = assignedClients();
  const solo = assigned.filter(client => !retained(client).length).length;
  const message = [
    `Remove ${coach.name}?`,
    assigned.length > solo && 'Shared clients will keep their other coaches. The next coach becomes primary if needed.',
    solo && `${solo} client${solo === 1 ? '' : 's'} with no other coach will move to ${replacement.name}.`,
    'This cannot be undone.',
  ].filter(Boolean).join(' ');
  UI.confirm(message, () => {
    // Sync can replace workspace records while the confirmation is open.
    if (!DB.coaches.some(item => item.id === replacement.id)) return Coaches.remove(id);
    const now = new Date().toISOString();
    assignedClients().forEach(client => {
      const coachIds = retained(client);
      if (!coachIds.length) coachIds.push(replacement.id);
      Object.assign(client, { coachIds, coachId: coachIds[0], updatedAt: now });
    });
    DB.teams.filter(team => team.coachIds?.includes(id)).forEach(team => {
      team.coachIds = team.coachIds.filter(coachId => coachId !== id);
      team.updatedAt = now;
    });
    DB.coaches = DB.coaches.filter(item => item.id !== id);
    if (Access.currentCoachId === id) Access.currentCoachId = replacement.id;
    if (Cal.connections[id]) Cal.disconnect(id).catch(error => UI.toast(error.message || 'Could not disconnect Cal.com.', 'bad'));
    saveDB();
    Access.updateNav();
    UI.toast('Coach removed.', 'good');
    UI.refresh();
  }, { yes: 'Remove coach' });
};

UI.renderers.coaches = Coaches.render;
