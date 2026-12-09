const Availability = {
  owner: null,
  listId: 'availability-windows',
  maxWindows: 4,

  localDate() {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  },

  render() {
    if (this.owner?.code !== State.code) {
      this.owner = {
        code: State.code,
        days: [],
        date: this.localDate(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        loading: true,
      };
      this.load(this.owner);
    }
    return `<section id="daily-availability" class="card mb" aria-labelledby="availability-title">${this.contents()}</section>`;
  },

  contents() {
    const { days, date, timeZone, loading, error, message } = this.owner;
    const entry = days.find(day => day.date === date);
    const windows = entry?.windows || [{}];
    const title = `<div class="card-head"><h2 id="availability-title">Daily availability</h2></div>
      <p class="muted mb">Add times you can attend a coaching session. Staff can share your windows in Discord.</p>`;
    if (loading) return `${title}<p role="status" class="muted">Loading availability…</p>`;
    if (error) return `${title}<p role="alert" class="bad">${E(error)}</p><button type="button" class="btn btn-sm mt" onclick="Availability.load()">Try again</button>`;

    return `${title}<form onsubmit="Availability.save(event)">
      <fieldset class="availability-fields" ${this.owner.saving ? 'disabled' : ''}>
        <div class="availability-basics">
          <label class="field"><span>Date</span><input id="availability-date" type="date" value="${E(date)}" required onchange="Availability.selectDate(this.value)"></label>
          <label class="field"><span>Time zone</span><input id="availability-zone" list="availability-zones" value="${E(entry?.timeZone || timeZone)}" maxlength="80" required aria-describedby="availability-help"></label>
        </div>
        <datalist id="availability-zones">${['UTC', ...(Intl.supportedValuesOf?.('timeZone') || [])].map(zone => `<option value="${E(zone)}"></option>`).join('')}</datalist>
        <div id="${this.listId}">${windows.map(window => this.windowRow(window)).join('')}</div>
        <p class="muted small" id="availability-help">An end time earlier than the start time ends the following day.</p>
        <div class="availability-actions mt">
          <button type="submit" class="btn btn-primary">Save availability</button>
          <button type="button" class="btn btn-sm" id="availability-add" onclick="Availability.addWindow()" ${windows.length >= this.maxWindows ? 'disabled' : ''}>Add time window</button>
          ${entry ? '<button type="button" class="btn btn-sm" onclick="Availability.save(null, true)">Clear this date</button>' : ''}
        </div>
      </fieldset>
      <p id="availability-status" class="availability-status small" role="status">${E(message || '')}</p>
    </form>
    <div class="availability-saved">
      <h3>Saved dates</h3>
      ${days.length ? days.map(day => `<div class="list-row">
        <div><b>${fmt(day.date)}</b><div class="muted small">${E(day.timeZone)}</div>
          <div>${day.windows.map(window => `${E(window.start)}–${E(window.end)}${window.end < window.start ? ' next day' : ''}`).join(' · ')}</div>
        </div>
        <button type="button" class="btn btn-sm" data-date="${E(day.date)}" aria-label="Edit ${E(fmt(day.date))} availability" onclick="Availability.selectDate(this.dataset.date, true)">Edit</button>
      </div>`).join('') : '<p class="muted small">No dates saved yet.</p>'}
    </div>`;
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

  selectDate(date, focus = false) {
    if (!date || this.owner.saving) return;
    this.owner.timeZone = document.getElementById('availability-zone').value.trim() || this.owner.timeZone;
    this.owner.date = date;
    this.owner.message = '';
    this.paint();
    if (focus) document.getElementById('availability-date').focus();
  },

  addWindow() {
    const list = document.getElementById(this.listId);
    if (list.children.length >= this.maxWindows) return;
    list.insertAdjacentHTML('beforeend', this.windowRow());
    document.getElementById('availability-add').disabled = list.children.length >= this.maxWindows;
    list.lastElementChild.querySelector('input').focus();
  },

  removeWindow(button) {
    const row = button.closest('[data-availability-window]');
    const list = row.parentElement;
    if (list.children.length === 1) row.querySelectorAll('input').forEach(input => { input.value = ''; });
    else row.remove();
    const add = document.getElementById('availability-add');
    add.disabled = false;
    if (list.children.length === 1) list.firstElementChild.querySelector('input').focus();
    else add.focus();
  },

  async save(event, clear = false) {
    event?.preventDefault();
    const owner = this.owner;
    if (owner.saving) return;
    const date = document.getElementById('availability-date').value;
    const timeZone = document.getElementById('availability-zone').value.trim();
    const windows = clear ? [] : Array.from(document.getElementById(this.listId).children, row => ({
      start: row.querySelector('[name="starts"]').value,
      end: row.querySelector('[name="ends"]').value,
    }));
    const status = document.getElementById('availability-status');
    const fieldset = document.querySelector('.availability-fields');
    owner.saving = true;
    fieldset.disabled = true;
    status.classList.remove('bad');
    status.textContent = 'Saving…';
    try {
      owner.days = (await window.clientApi.availabilityPut(owner.code, { date, timeZone, windows })).days;
      owner.date = date;
      owner.timeZone = timeZone || owner.timeZone;
      owner.message = clear ? 'Availability cleared for this date.' : 'Availability saved.';
      owner.saving = false;
      if (owner === this.owner) this.paint();
    } catch (error) {
      status.classList.add('bad');
      status.textContent = error.message || 'Could not save availability. Try again when connected.';
    } finally {
      owner.saving = false;
      fieldset.disabled = false;
      const currentFieldset = owner === this.owner && State.code === owner.code && document.querySelector('.availability-fields');
      if (currentFieldset) currentFieldset.disabled = false;
    }
  },
};
