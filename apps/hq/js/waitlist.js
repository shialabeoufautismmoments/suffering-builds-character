/* =============================================================================
   LEADS - durable pipeline of bookings and requests. Website submissions live in
   Netlify Blobs; older desktop-only leads remain editable for compatibility.
   ============================================================================= */
const Waitlist = {
  items: [],
  loaded: false,
  loading: false,
  filter: 'Open',
  focusId: '',
  statuses: ['New', 'Contacted', 'Qualified', 'Booked', 'Closed', 'Archived'],
};

Waitlist.isRemote = () => !!(window.COACHSBC_WEB && window.api.coachLeadsGet);
Waitlist.isOpen = lead => !['Closed', 'Archived'].includes(lead.status || 'New');
Waitlist.focusLabel = lead => lead.coachingFocus === 'Both' ? 'Mechanics and gamesense' : lead.coachingFocus;
Waitlist.paymentLabel = function ({ payment }) {
  if (!payment) return '';
  const label = { unpaid: 'Not paid yet', expired: 'Not paid, checkout expired', processing: 'Payment processing', failed: 'Payment failed' }[payment.status]
    || payment.status[0].toUpperCase() + payment.status.slice(1);
  const amount = `$${(payment.amount / 100).toFixed(2)} ${payment.currency.toUpperCase()}`;
  return `${payment.test ? '[TEST] ' : ''}${label}: ${amount}${payment.sessions > 1 ? ` for ${payment.sessions} sessions` : ''}`;
};
Waitlist.packageLabel = lead => [lead.packageName, lead.packagePrice,
  ...(lead.packageDiscounts || []).map(step => `${step.percentOff}% off ${step.sessions} or more`)].join(' · ');
// Stripe's count is what the player paid for. The form's count is only a request until then.
Waitlist.sessionCount = lead => Waitlist.isPaid(lead) ? +lead.payment.sessions || 1 : +lead.sessionCount || 1;
// What a converted lead receives. A package sold once at a flat price takes its name and sessions from
// the template linked to it under Finance.
Waitlist.purchase = function (lead) {
  const template = lead.packageId && !/\/session/i.test(lead.packagePrice || '') &&
    (DB.packageTemplates || []).find(item => item.websitePackageId === lead.packageId);
  return template ? { name: template.name, total: +template.total || 1, templateId: template.id }
    : { name: lead.packageName, total: Waitlist.sessionCount(lead) };
};
Waitlist.isPaid = lead => ['paid', 'partly refunded', 'refunded', 'disputed'].includes(lead?.payment?.status);
Waitlist.copyPaymentLink = async function (id) {
  try { await navigator.clipboard.writeText(Waitlist.find(id).paymentUrl); UI.toast('Booking link copied.', 'good'); }
  catch { UI.toast('Could not copy the booking link.', 'bad'); }
};
Waitlist.coachName = id => ((DB.coaches || []).find(coach => coach.id === id) || {}).name || 'Unassigned';
Waitlist.all = function () {
  const remoteIds = new Set(Waitlist.items.map(lead => lead.id));
  const legacy = (DB.leads || []).filter(lead => !remoteIds.has(lead.id)).map(lead => ({
    ...lead,
    status: lead.status || 'New',
    internalNotes: lead.internalNotes || lead.notes || '',
    source: lead.source || 'legacy',
    _storage: 'legacy',
  }));
  return [...Waitlist.items, ...legacy].sort((a, b) =>
    String(b.createdAt || b.contactDate || '').localeCompare(String(a.createdAt || a.contactDate || ''))
  );
};

Waitlist.load = async function () {
  if (!Waitlist.isRemote() || Waitlist.loading) return;
  Waitlist.loading = true;
  try {
    const result = await window.api.coachLeadsGet();
    Waitlist.items = result.leads || [];
    Waitlist.loaded = true;
  } catch (error) {
    UI.toast(error.message || 'Could not load leads.', 'bad');
  } finally {
    Waitlist.loading = false;
    if (UI.currentView === 'waitlist') UI.refresh();
  }
};

UI.renderers.waitlist = function (el) {
  if (Waitlist.isRemote() && !Waitlist.loaded) {
    el.innerHTML = `<div class="page-head"><div><div class="kicker">COACHING PIPELINE</div><h1>Leads</h1><div class="sub">Loading saved bookings...</div></div></div>`;
    Waitlist.load();
    return;
  }

  const all = Waitlist.all();
  const visible = all.filter(lead => {
    if (Waitlist.filter === 'All') return true;
    if (Waitlist.filter === 'Open') return Waitlist.isOpen(lead);
    return (lead.status || 'New') === Waitlist.filter;
  });
  const count = status => all.filter(lead => (lead.status || 'New') === status).length;

  el.innerHTML = `
    <div class="page-head">
      <div><div class="kicker">COACHING PIPELINE</div><h1>Leads</h1><div class="sub">Every website booking and request is saved here before Discord is notified.</div></div>
      <div class="flex gap-sm wrap">
        ${window.api?.coachingOpenings ? '<button class="btn" onclick="Waitlist.openings()">Public availability</button>' : ''}
        <button class="btn btn-primary" onclick="Waitlist.edit()">+ Add lead</button>
      </div>
    </div>
    <div class="lead-stats">
      ${['New', 'Contacted', 'Qualified', 'Booked'].map(status => `<button class="lead-stat ${Waitlist.filter === status ? 'active' : ''}" onclick="Waitlist.setFilter('${status}')"><span>${UI.escape(status)}</span><b>${count(status)}</b></button>`).join('')}
    </div>
    <div class="lead-toolbar" role="group" aria-label="Filter leads">
      ${['Open', 'All', 'New', 'Contacted', 'Qualified', 'Booked', 'Closed', 'Archived'].map(status => `<button class="btn btn-sm ${Waitlist.filter === status ? 'btn-primary' : 'btn-ghost'}" onclick="Waitlist.setFilter('${status}')">${UI.escape(status)}</button>`).join('')}
      ${Waitlist.isRemote() ? '<button class="btn btn-sm btn-ghost" onclick="Waitlist.reload()">Refresh</button>' : ''}
    </div>
    ${visible.length ? `<div class="lead-list">${visible.map(Waitlist.card).join('')}</div>`
      : UI.emptyState('INBOX', `No ${Waitlist.filter.toLowerCase()} leads`, 'New bookings and requests will appear here automatically.')}`;

  if (Waitlist.focusId) {
    const targetId = Waitlist.focusId;
    setTimeout(() => document.querySelector(`[data-lead-id="${CSS.escape(targetId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }
};

Waitlist.openings = async function () {
  UI.modal('<div id="opening-editor">Loading public availability…</div>');
  const editor = document.getElementById('opening-editor');
  try {
    const { games, coaches, entries, version } = await window.api.coachingOpenings();
    if (!editor.isConnected) return;
    editor.innerHTML = `
      <div class="modal-head"><h2>Public availability</h2><button class="close-x" aria-label="Close" onclick="UI.closeModal()">&times;</button></div>
      <p class="muted mb">Choose which coaches appear on each game page. Leave all coaches unlisted to show “Ask about availability”. Changes appear on the site within a minute.</p>
      ${games.map((game, i) => `<h3>${UI.escape(game)}</h3><div class="row">${coaches.map((coach, j) => {
        const current = entries.find(e => e.game === game && e.coach === coach.id)?.status;
        return `<label class="field"><span>${UI.escape(coach.name)}</span>
          <select data-game="${i}" data-coach="${j}">
            <option value="">Unlisted</option>
            <option value="open" ${current === 'open' ? 'selected' : ''}>Accepting clients</option>
            <option value="waitlist" ${current === 'waitlist' ? 'selected' : ''}>Waitlist only</option>
          </select></label>`;
      }).join('')}</div>`).join('')}
      <p role="alert"></p>
      <div class="modal-foot"><button class="btn" onclick="UI.closeModal()">Cancel</button>
      <button class="btn btn-primary" id="publish-openings">Publish availability</button></div>`;
    const button = editor.querySelector('#publish-openings');
    button.onclick = async () => {
      const selects = [...editor.querySelectorAll('select')];
      const entries = selects.filter(s => s.value).map(s => ({
        game: games[s.dataset.game], coach: coaches[s.dataset.coach].id, status: s.value,
      }));
      button.disabled = true;
      selects.forEach(s => { s.disabled = true; });
      try {
        const result = await window.api.publishOpenings({ entries, version });
        if (!result.ok) throw new Error(result.error || 'Could not publish availability.');
        if (editor.isConnected) UI.closeModal();
        UI.toast('Public availability updated.', 'good');
      } catch (error) {
        editor.querySelector('[role="alert"]').textContent = error.message;
        button.disabled = false;
        selects.forEach(s => { s.disabled = false; });
      }
    };
  } catch (error) {
    editor.textContent = error.message;
    const close = document.createElement('button');
    close.className = 'btn';
    close.textContent = 'Close';
    close.onclick = UI.closeModal;
    editor.append(close);
  }
};

Waitlist.card = function (lead) {
  const id = UI.escape(lead.id);
  const status = lead.status || 'New';
  const coachOptions = [`<option value="">Unassigned</option>`, ...(DB.coaches || []).map(coach =>
    `<option value="${UI.escape(coach.id)}" ${coach.id === lead.assignedCoachId ? 'selected' : ''}>${UI.escape(coach.name)}</option>`
  )].join('');
  const booking = (DB.scheduled || []).find(session => session.leadId === lead.id && !session.done);
  const submitted = lead.createdAt ? UI.fmtDate(lead.createdAt.slice(0, 10)) : (lead.contactDate ? UI.fmtDate(lead.contactDate) : 'Unknown');
  return `<article class="lead-card ${Waitlist.focusId === lead.id ? 'focused' : ''}" data-lead-id="${id}">
    <div class="lead-card-main">
      <div class="lead-card-title"><div><h2>${UI.escape(lead.name || lead.discord || 'Unnamed lead')}</h2><p>${UI.escape(lead.discord || 'No Discord username')} · ${UI.escape(lead.game || 'Game not provided')} · ${UI.escape(lead.rank || 'Rank not provided')}</p></div><span class="lead-source">${UI.escape(lead.source || 'manual')}</span></div>
      <p class="lead-goals">${UI.escape(lead.goals || lead.internalNotes || 'No coaching goals recorded.')}</p>
      <div class="lead-meta">
        <span>Submitted ${submitted}</span>
        ${booking ? `<span>Session booked: ${UI.escape(Business.when(booking))}</span>` : ''}
        ${lead.coachingFocus ? `<span>Coaching focus: ${UI.escape(Waitlist.focusLabel(lead))}</span>` : ''}
        ${lead.preferredCoachName ? `<span>Preferred coach: ${UI.escape(lead.preferredCoachName)}</span>` : ''}
        ${lead.packageName ? `<span>${UI.escape(Waitlist.packageLabel(lead))}</span>` : ''}
        ${lead.payment ? `<span><b>${UI.escape(Waitlist.paymentLabel(lead))}</b></span>` : ''}
        ${Waitlist.purchase(lead).templateId ? `<span>Gets ${UI.escape(Waitlist.purchase(lead).name)}: ${Waitlist.purchase(lead).total} sessions</span>` : ''}
        ${lead.service ? `<span>${UI.escape(lead.service)}</span>` : ''}
        ${lead.sessionCount > 1 && !Waitlist.isPaid(lead) ? `<span>${+lead.sessionCount} sessions requested</span>` : ''}
        ${lead.role ? `<span>${UI.escape(lead.role)}</span>` : ''}
        ${lead.referralCode ? `<span>Referral: ${UI.escape(lead.referralCode)}</span>` : ''}
        ${lead.utmCampaign ? `<span>Campaign: ${UI.escape(lead.utmCampaign)}</span>` : ''}
        ${lead.landingPath ? `<span>Landing: ${UI.escape(lead.landingPath)}</span>` : ''}
      </div>
    </div>
    <div class="lead-card-controls">
      <label><span>Status</span><select onchange="Waitlist.quickUpdate('${id}', 'status', this.value)">${Waitlist.statuses.map(value => `<option ${value === status ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
      <label><span>Assigned coach</span><select onchange="Waitlist.quickUpdate('${id}', 'assignedCoachId', this.value)">${coachOptions}</select></label>
      <div class="lead-actions">${lead.paymentUrl ? `<button class="btn btn-xs btn-ghost" onclick="Waitlist.copyPaymentLink('${id}')">Copy booking link</button>` : ''}${status !== 'Booked' ? `<button class="btn btn-xs btn-primary" onclick="Waitlist.convert('${id}')">Convert</button>` : ''}<button class="btn btn-xs btn-ghost" onclick="Waitlist.edit('${id}')">Open</button>${status !== 'Archived' ? `<button class="btn btn-xs btn-danger" onclick="Waitlist.archive('${id}')">Archive</button>` : ''}</div>
    </div>
  </article>`;
};

Waitlist.setFilter = function (value) {
  Waitlist.filter = value;
  UI.refresh();
};

Waitlist.reload = function () {
  Waitlist.loaded = false;
  UI.refresh();
};

Waitlist.find = id => Waitlist.all().find(lead => lead.id === id);

Waitlist.edit = function (id = '') {
  const lead = id ? Waitlist.find(id) : null;
  const f = (key, fallback = '') => UI.escape(lead ? (lead[key] ?? fallback) : fallback);
  const status = lead?.status || 'New';
  UI.modal(`
    <div class="modal-head"><div><h2>${lead ? 'Lead details' : 'Add lead'}</h2>${lead ? `<p class="muted">${UI.escape(lead.source || 'manual')} · ${UI.escape(lead.id)}</p>` : ''}</div><button class="close-x" onclick="UI.closeModal()">&times;</button></div>
    <div class="row">
      <label class="field"><span>Player name</span><input id="l-name" value="${f('name')}" placeholder="Player name"></label>
      <label class="field"><span>Discord username</span><input id="l-discord" value="${f('discord')}" placeholder="username"></label>
    </div>
    ${lead?.coachingFocus ? `<p>Coaching focus: ${UI.escape(Waitlist.focusLabel(lead))}</p>` : ''}
    ${lead?.packageName ? `<p>Package: ${UI.escape(Waitlist.packageLabel(lead))}</p>` : ''}
    ${lead?.preferredCoachName ? `<p>Preferred coach: ${f('preferredCoachName')}</p>` : ''}
    <div class="row">
      <label class="field"><span>Game</span><input id="l-game" value="${f('game', 'Overwatch 2')}"></label>
      <label class="field"><span>Rank</span><input id="l-rank" value="${f('rank')}" placeholder="e.g. Diamond"></label>
      <label class="field"><span>${Apex.isClient(lead) || Valorant.isClient(lead) ? Mechanics.termsFor(lead).plural : 'Role / heroes'}</span><input id="l-role" value="${f('role')}"></label>
    </div>
    <div class="row">
      <label class="field"><span>Service</span><input id="l-service" value="${f('service')}"></label>
      <label class="field"><span>Sessions</span><input type="number" min="1" max="52" id="l-sessionCount" value="${lead ? Waitlist.sessionCount(lead) : 1}" ${Waitlist.isPaid(lead) ? 'readonly title="Paid on Stripe"' : ''}></label>
      <label class="field"><span>Status</span><select id="l-status">${Waitlist.statuses.map(value => `<option ${value === status ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
      <label class="field"><span>Assigned coach</span><select id="l-assignedCoachId"><option value="">Unassigned</option>${(DB.coaches || []).map(coach => `<option value="${UI.escape(coach.id)}" ${coach.id === lead?.assignedCoachId ? 'selected' : ''}>${UI.escape(coach.name)}</option>`).join('')}</select></label>
    </div>
    <label class="field"><span>Availability</span><input id="l-availability" value="${f('availability')}"></label>
    <label class="field"><span>VOD / replay link</span><input id="l-vodUrl" type="url" value="${f('vodUrl')}"></label>
    <label class="field"><span>Coaching goals</span><textarea id="l-goals" placeholder="What they want to improve">${f('goals')}</textarea></label>
    <div class="row"><label class="field"><span>Referral code</span><input id="l-referralCode" value="${f('referralCode')}" placeholder="HONE-PLAYER-XXXXX"></label><label class="field"><span>Campaign</span><input id="l-utmCampaign" value="${f('utmCampaign')}" placeholder="summer-campaign"></label><label class="field"><span>Landing page</span><input id="l-landingPath" value="${f('landingPath')}" placeholder="/coaching.html"></label></div>
    <label class="field"><span>Internal notes</span><textarea id="l-internalNotes" placeholder="Follow-up notes, budget, next action...">${f('internalNotes', lead?.notes || '')}</textarea></label>
    <div class="modal-foot"><button class="btn btn-ghost" onclick="UI.closeModal()">Cancel</button><button class="btn btn-primary" onclick="Waitlist.save('${UI.escape(id)}')">${lead ? 'Save changes' : 'Add lead'}</button></div>`);
};

Waitlist.formData = function () {
  const get = key => document.getElementById(`l-${key}`).value.trim();
  return {
    name: get('name'), discord: get('discord'), game: get('game'), rank: get('rank'), role: get('role'),
    service: get('service'), sessionCount: Number(get('sessionCount')), status: get('status'), assignedCoachId: get('assignedCoachId'),
    availability: get('availability'), vodUrl: get('vodUrl'), goals: get('goals'), internalNotes: get('internalNotes'),
    referralCode: get('referralCode'), utmCampaign: get('utmCampaign'), landingPath: get('landingPath'),
  };
};

Waitlist.save = async function (id = '') {
  const data = Waitlist.formData();
  if (!Number.isInteger(data.sessionCount) || data.sessionCount < 1 || data.sessionCount > 52) return UI.toast('Enter 1 to 52 sessions.', 'bad');
  if (!data.name && !data.discord) return UI.toast('Add a player name or Discord username.', 'bad');
  const existing = id ? Waitlist.find(id) : null;
  try {
    if (Waitlist.isRemote() && (!existing || existing._storage !== 'legacy')) {
      const result = id
        ? await window.api.coachLeadsPut({ id, ...data })
        : await window.api.coachLeadsPost(data);
      if (!result.lead) throw new Error(result.error || 'Could not save the lead.');
      if (id) Waitlist.items = Waitlist.items.map(lead => lead.id === id ? result.lead : lead);
      else Waitlist.items.unshift(result.lead);
    } else if (id) {
      Object.assign(DB.leads.find(lead => lead.id === id), data, { notes: data.internalNotes, updatedAt: new Date().toISOString() });
      saveDB();
    } else {
      (DB.leads ||= []).push({ id: uid(), ...data, notes: data.internalNotes, source: 'manual', createdAt: new Date().toISOString() });
      saveDB();
    }
    UI.closeModal();
    UI.toast('Lead saved.', 'good');
    UI.refresh();
  } catch (error) {
    UI.toast(error.message || 'Could not save the lead.', 'bad');
  }
};

Waitlist.quickUpdate = async function (id, field, value, extra = {}) {
  const lead = Waitlist.find(id);
  if (!lead) return;
  try {
    if (Waitlist.isRemote() && lead._storage !== 'legacy') {
      const result = await window.api.coachLeadsPut({ id, [field]: value, ...extra });
      Waitlist.items = Waitlist.items.map(item => item.id === id ? result.lead : item);
    } else {
      const local = DB.leads.find(item => item.id === id);
      if (local) Object.assign(local, { [field]: value, ...extra, updatedAt: new Date().toISOString() });
      saveDB();
    }
    UI.toast('Lead updated.', 'good');
    UI.refresh();
  } catch (error) {
    UI.toast(error.message || 'Could not update the lead.', 'bad');
    UI.refresh();
  }
};

Waitlist.archive = function (id) {
  const lead = Waitlist.find(id);
  if (!lead) return;
  UI.confirm(`Archive ${lead.name || lead.discord || 'this lead'}? The record will be retained.`, () => Waitlist.quickUpdate(id, 'status', 'Archived'), { yes: 'Archive' });
};

Waitlist.convert = function (id) {
  const lead = Waitlist.find(id);
  if (!lead) return;
  if ((lead.status || 'New') === 'Booked') return UI.toast('This lead has already been converted.', 'bad');
  const name = lead.name || lead.discord || 'New Client';
  const paid = lead.payment?.status === 'paid';
  const { total: count, ...purchase } = paid ? Waitlist.purchase(lead) : { total: Waitlist.sessionCount(lead) };
  const summary = paid ? ` They’ll start with ${count} prepaid session${count === 1 ? '' : 's'}.` : '';
  UI.confirm(`Convert "${name}" to an active client and mark the lead as booked?${summary}`, async () => {
    const coachId = lead.assignedCoachId || Access.currentCoachId || '';
    const client = {
      id: uid(), name, game: lead.game || 'Overwatch 2', rank: lead.rank || '', role: lead.role || '',
      discord: lead.discord || '', coachId, coachIds: coachId ? [coachId] : [],
      dpi: '', sens: '', cm360: '',
      notes: [lead.packageName && [lead.packageName, lead.packagePrice].join(" · "), lead.coachingFocus && `Coaching focus: ${Waitlist.focusLabel(lead)}`, lead.internalNotes || lead.goals].filter(Boolean).join('\n'),
      goals: lead.goals ? [{ id: uid(), text: lead.goals, done: false, createdAt: new Date().toISOString() }] : [], heroes: [], prs: {}, activity: {},
      referralCode: '', leadId: id, createdAt: new Date().toISOString(),
    };
    if (paid) {
      client.packages = [{
        id: uid(), ...purchase, total: count, used: 0,
        price: lead.payment.amount / 100, paid: true, date: UI.today(),
      }];
    }
    if (paid || count > 1) {
      // Times the player already picked on Cal.com count toward this through the lead ID.
      client.sessionRequests = [{
        id: `lead-${id}`, leadId: id, status: 'open', source: 'website', sessionCount: Math.min(count, 52), service: lead.service || '',
        preferredTimes: lead.availability || '', message: '', createdAt: client.createdAt,
      }];
    }
    if (Mechanics.catalogFor(client)) {
      // The booking form stores the selected names in the existing role / heroes field.
      const names = client.role.split(',').map(name => Mechanics.hero(name, client)?.name).filter(Boolean);
      client.heroes = Array.from(new Set(names), name => Mechanics.poolEntry(name, client));
    }
    if (typeof Referrals !== 'undefined') client.referralCode = Referrals.codeCandidate(client);
    DB.clients.push(client);
    (DB.scheduled || []).filter(session => session.leadId === id && !session.clientId)
      .forEach(session => Object.assign(session, { clientId: client.id, updatedAt: client.createdAt }));
    if (typeof Referrals !== 'undefined') Referrals.recordConversion(lead, client);
    DB.activeClientId = client.id;
    saveDB();
    await Waitlist.quickUpdate(id, 'status', 'Booked', { convertedClientId: client.id });
    UI.updateClientPill();
    UI.toast(`${name} is now an active client.`, 'good');
    App.nav('dashboard');
  }, { danger: false, yes: 'Convert' });
};
