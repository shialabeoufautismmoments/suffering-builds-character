const Availability = {
  owner: null,
  listId: 'availability-windows',
  maxWindows: 4,
  maxDaysAhead: 90,

  todayIn(timeZone) {
    try {
      return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch {
      // Keep the picker usable while the user corrects a partially typed zone.
      return this.todayIn(undefined);
    }
  },

  render() {
    if (this.owner?.code !== State.code) {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      this.owner = {
        code: State.code, days: [], dates: [], timeZone, windows: [{}],
        month: this.todayIn(timeZone).slice(0, 7), loading: true,
      };
      this.load(this.owner);
    }
    return `<section id="daily-availability" class="card mb" aria-labelledby="availability-title">${this.contents()}</section>`;
  },

  contents() {
    const { days, windows, timeZone, loading, saving, error, message } = this.owner;
    const title = `<div class="card-head"><h2 id="availability-title">Daily availability</h2></div>
      <p class="muted mb">Select one or more dates to share the same times with your coach. Choose up to 90 days ahead.</p>`;
    if (loading) return `${title}<p role="status" class="muted">Loading availability…</p>`;
    if (error) return `${title}<p role="alert" class="bad">${E(error)}</p><button type="button" class="btn btn-sm mt" onclick="Availability.load()">Try again</button>`;

    return `${title}<div class="availability-layout">
    <form onsubmit="Availability.save(event)" oninput="Availability.rememberTimes(event)">
      <fieldset class="availability-fields" ${saving ? 'disabled' : ''}>
        <div id="availability-calendar" role="group" aria-label="Select availability dates">${this.calendar()}</div>
        <div class="availability-editor">
          <div id="availability-selection" aria-live="polite">${this.selection()}</div>
          <label class="field"><span>Time zone</span><input id="availability-zone" list="availability-zones" value="${E(timeZone)}" maxlength="80" required></label>
          <datalist id="availability-zones">${['UTC', ...(Intl.supportedValuesOf?.('timeZone') || [])].map(zone => `<option value="${E(zone)}"></option>`).join('')}</datalist>
          <div id="${this.listId}">${windows.map(window => this.windowRow(window)).join('')}</div>
          <p class="muted small">An end time earlier than the start time ends the following day.</p>
          <button type="button" class="btn btn-sm mt" id="availability-add" onclick="Availability.addWindow()" ${windows.length >= this.maxWindows ? 'disabled' : ''}>+ Add time window</button>
          <div id="availability-actions" class="availability-actions mt">${this.actions()}</div>
        </div>
      </fieldset>
      <p id="availability-status" class="availability-status small ${this.owner.saveError ? 'bad' : 'good'}" role="status">${saving ? 'Saving…' : E(this.owner.saveError || message || '')}</p>
    </form>
    <div class="availability-saved">
      <h3>Saved dates</h3>
      ${days.length ? days.map(day => `<div class="list-row">
        <div><b>${fmt(day.date)}</b> <span class="muted small">${E(day.timeZone)}</span>
          <div>${day.windows.map(window => `${E(window.start)}–${E(window.end)}${window.end < window.start ? ' next day' : ''}`).join(' · ')}</div>
        </div>
        <button type="button" class="btn btn-sm" data-date="${E(day.date)}" aria-label="Edit ${E(fmt(day.date))} availability" onclick="Availability.edit(this.dataset.date)" ${saving ? 'disabled' : ''}>Edit</button>
      </div>`).join('') : '<p class="muted small">No dates saved yet.</p>'}
    </div></div>`;
  },

  calendar() {
    const { month, timeZone, days, dates } = this.owner;
    const today = this.todayIn(timeZone);
    const limit = new Date(`${today}T00:00:00Z`);
    limit.setUTCDate(limit.getUTCDate() + this.maxDaysAhead);
    const last = limit.toISOString().slice(0, 10);
    const cursor = new Date(`${month}-01T00:00:00Z`);
    const label = cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const saved = new Set(days.map(day => day.date));
    const buttons = [];
    const monthIndex = cursor.getUTCMonth();
    while (cursor.getUTCMonth() === monthIndex) {
      const date = cursor.toISOString().slice(0, 10);
      const selected = dates.includes(date);
      const hasTimes = saved.has(date);
      const start = cursor.getUTCDate() === 1 ? `style="grid-column:${cursor.getUTCDay() + 1}"` : '';
      buttons.push(`<button type="button" class="availability-day${hasTimes ? ' saved' : ''}" ${start}
        data-date="${date}" aria-pressed="${selected}" aria-label="${fmt(date)}${hasTimes ? ', saved' : ''}"
        ${date === today ? 'aria-current="date"' : ''} ${!selected && !hasTimes && (date < today || date > last) ? 'disabled' : ''}
        onclick="Availability.toggleDate(this.dataset.date)">${cursor.getUTCDate()}</button>`);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return `<div class="availability-month">
        <button type="button" class="btn btn-sm" aria-label="Previous month" onclick="Availability.moveMonth(-1)" ${month <= today.slice(0, 7) ? 'disabled' : ''}>‹</button>
        <b aria-live="polite">${label}</b>
        <button type="button" class="btn btn-sm" aria-label="Next month" onclick="Availability.moveMonth(1)" ${month >= last.slice(0, 7) ? 'disabled' : ''}>›</button>
      </div>
      <div class="availability-grid">
        ${['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(name => `<span aria-hidden="true">${name}</span>`).join('')}
        ${buttons.join('')}
      </div>
      <div class="availability-key muted small"><span>Selected</span><span>Saved</span></div>`;
  },

  selection() {
    const { dates, days } = this.owner;
    if (!dates.length) return '<b>Select dates on the calendar</b>';
    const saved = days.filter(day => dates.includes(day.date));
    return `<div class="split"><b>${dates.length} date${dates.length === 1 ? '' : 's'} selected</b>
        <button type="button" class="btn btn-sm" onclick="Availability.deselect()">Deselect all</button></div>
      <div class="availability-summary small muted">${dates.map(date => fmt(date).split(',')[0]).join(' · ')}</div>
      ${saved.length ? `<p class="small warn">Saving will replace the times on ${saved.length === 1 ? fmt(saved[0].date) : `${saved.length} saved dates`}.</p>` : ''}`;
  },

  actions() {
    const { dates, days } = this.owner;
    const hasSaved = days.some(day => dates.includes(day.date));
    return `<button type="submit" class="btn btn-primary" ${dates.length ? '' : 'disabled'}>${dates.length > 1 ? `Save for ${dates.length} dates` : 'Save availability'}</button>
      ${hasSaved ? `<button type="button" class="btn btn-sm" onclick="Availability.save(null, true)">${dates.length === 1 ? 'Clear this date' : 'Clear selected dates'}</button>` : ''}`;
  },

  moveMonth(offset) {
    const cursor = new Date(`${this.owner.month}-01T00:00:00Z`);
    cursor.setUTCMonth(cursor.getUTCMonth() + offset);
    this.owner.month = cursor.toISOString().slice(0, 7);
    this.updateCalendar();
    const arrows = document.querySelectorAll('.availability-month button');
    const next = arrows[offset > 0 ? 1 : 0];
    (next.disabled ? document.querySelector('.availability-day:not(:disabled)') : next)?.focus();
  },

  updateCalendar() {
    document.getElementById('availability-calendar').innerHTML = this.calendar();
  },

  updateSelection() {
    this.owner.message = this.owner.saveError = '';
    document.getElementById('availability-status').textContent = '';
    this.updateCalendar();
    document.getElementById('availability-selection').innerHTML = this.selection();
    document.getElementById('availability-actions').innerHTML = this.actions();
  },

  deselect() {
    this.owner.dates = [];
    this.updateSelection();
  },

  toggleDate(date) {
    const { dates, days } = this.owner;
    if (this.owner.saving) return;
    if (!dates.length && days.some(day => day.date === date) && !this.owner.edited) {
      this.edit(date);
      return;
    }
    this.owner.dates = dates.includes(date) ? dates.filter(d => d !== date) : [...dates, date].sort();
    this.updateSelection();
    document.querySelector(`#availability-calendar [data-date="${date}"]`)?.focus({ preventScroll: true });
  },

  edit(date) {
    const day = this.owner.days.find(day => day.date === date);
    if (!day || this.owner.saving) return;
    Object.assign(this.owner, { dates: [date], month: date.slice(0, 7), timeZone: day.timeZone, windows: day.windows, edited: false, message: '', saveError: '' });
    this.paint();
    document.querySelector(`#availability-calendar [data-date="${date}"]`)?.focus();
  },

  rememberTimes(event) {
    this.owner.timeZone = document.getElementById('availability-zone').value.trim();
    this.owner.edited = true;
    if (event?.target.id === 'availability-zone') this.updateCalendar();
    this.owner.windows = Array.from(document.getElementById(this.listId).children, row => ({
      start: row.querySelector('[name="starts"]').value,
      end: row.querySelector('[name="ends"]').value,
    }));
  },

  windowRow(window = {}) {
    return `<div class="availability-window" data-availability-window>
      <label class="field"><span>Start time</span><input type="time" name="starts" value="${E(window.start || '')}" required></label>
      <label class="field"><span>End time</span><input type="time" name="ends" value="${E(window.end || '')}" required></label>
      <button type="button" class="btn btn-sm" aria-label="Remove time window" onclick="Availability.removeWindow(this)">Remove</button>
    </div>`;
  },

  paint() {
    const card = document.getElementById('daily-availability');
    if (card && this.owner?.code === State.code) card.innerHTML = this.contents();
  },

  async load(owner = this.owner) {
    owner.loading = true;
    owner.error = '';
    this.paint();
    try {
      owner.days = (await window.clientApi.availabilityGet(owner.code)).days;
    } catch (error) {
      owner.error = error.message || 'Could not load availability.';
    } finally {
      owner.loading = false;
      if (owner === this.owner) this.paint();
    }
  },

  addWindow() {
    const list = document.getElementById(this.listId);
    if (list.children.length >= this.maxWindows) return;
    list.insertAdjacentHTML('beforeend', this.windowRow());
    document.getElementById('availability-add').disabled = list.children.length >= this.maxWindows;
    this.rememberTimes();
    list.lastElementChild.querySelector('input').focus();
  },

  removeWindow(button) {
    const row = button.closest('[data-availability-window]');
    const list = row.parentElement;
    if (list.children.length === 1) row.querySelectorAll('input').forEach(input => { input.value = ''; });
    else row.remove();
    const add = document.getElementById('availability-add');
    add.disabled = false;
    this.rememberTimes();
    if (list.children.length === 1) list.firstElementChild.querySelector('input').focus();
    else add.focus();
  },

  async save(event, clear = false) {
    event?.preventDefault();
    const owner = this.owner;
    if (owner.saving || !owner.dates.length) return;
    this.rememberTimes();
    const { dates, timeZone } = owner;
    const windows = clear ? [] : owner.windows;
    const saved = owner.days.filter(day => dates.includes(day.date));
    if (clear && !confirm(`Clear availability for ${saved.map(day => fmt(day.date)).join(' · ')}?`)) return;
    owner.saving = true;
    owner.saveError = '';
    owner.message = '';
    this.paint();
    try {
      owner.days = (await window.clientApi.availabilityPut(owner.code, { dates, timeZone, windows })).days;
      const count = clear ? saved.length : dates.length;
      owner.message = `Availability ${clear ? 'cleared' : 'saved'} for ${count} date${count === 1 ? '' : 's'}.`;
      owner.dates = [];
      owner.windows = [{}];
      owner.edited = false;
    } catch (error) {
      owner.saveError = error.message || 'Could not save availability. Try again when connected.';
    } finally {
      owner.saving = false;
      if (owner === this.owner) this.paint();
    }
  },
};
