import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { calBookingUrl } from '../apps/shared/cal-link.mjs';

const scripts = await Promise.all(['access', 'store', 'ui', 'coaches', 'cal', 'business'].map(name =>
  readFile(new URL(`../apps/hq/js/${name}.js`, import.meta.url), 'utf8')
));
const userId = '1234567890123456789';

function harness({ remote = false } = {}) {
  const fields = {};
  const field = id => fields[id] ||= {
    value: '', classList: { remove() {} },
    setCustomValidity(message) { this.error = message; },
    reportValidity() { this.reported = true; },
  };
  const saves = [];
  const hq = vm.runInNewContext(scripts.join('\n') + '\n({ DB, UI, Access, Coaches, Cal, Business })', {
    document: {
      getElementById: id => !remote && /^coach-(cal|public)/.test(id) ? null : field(id),
      addEventListener() {}, querySelectorAll: () => [],
    },
    Sessions: { showAvailability() {} },
    setTimeout: callback => callback(), clearTimeout() {},
    window: { COACHSBC_WEB: remote, api: { coachCalSync() {}, saveStore: async data => saves.push(JSON.parse(data)) } },
  });
  hq.Cal.bookingUrl = calBookingUrl;
  Object.assign(hq.UI, {
    modal(html) { field('modal').innerHTML = html; }, closeModal() {}, refresh() {}, toast() {},
  });
  return { ...hq, field, saves };
}

test('Coaches stores Discord IDs as strings separately from usernames and supports editing', async () => {
  const { Coaches, DB, field, saves } = harness();
  Coaches.edit();
  assert.match(field('modal').innerHTML, /id="coach-discord-id"/);
  field('coach-name').value = 'Alex';
  field('coach-discord').value = 'alex.coaches';
  field('coach-discord-id').value = `  ${userId}  `;
  await Coaches.save();
  const [coach] = DB.coaches;
  assert.equal(saves[0].coaches[0].discordId, userId);
  assert.equal(coach.discord, 'alex.coaches');
  assert.match(Coaches.card(coach, Coaches.metrics(coach)), /Discord linked/);
  Coaches.edit(coach.id);
  assert.match(field('modal').innerHTML, new RegExp(`id="coach-discord-id"[^>]*value="${userId}"`));
  field('coach-discord-id').value = '<@!12345678901234567>';
  await Coaches.save(coach.id);
  assert.equal(coach.discordId, '12345678901234567');
  assert.equal(coach.discord, 'alex.coaches');
});

test('adding a Discord ID in the web editor preserves the booking link, request form mapping and Cal.com connection', async () => {
  const { Coaches, Cal, DB, field, saves } = harness({ remote: true });
  assert.equal(Cal.isRemote(), true);
  const calLink = 'https://cal.com/alex/coaching';
  const coach = { id: 'team-alex', name: 'Alex', calLink, publicCoachId: 'public-alex' };
  DB.coaches.push(coach);
  Coaches.publicCoaches = [{ id: 'public-alex', name: 'Alex Coaching' }];
  const connection = { account: 'alex', syncedAt: '2026-09-07T12:00:00Z' };
  Cal.connections[coach.id] = connection;
  const calls = [];
  Cal.connect = async () => calls.push('connect');
  Cal.disconnect = async () => calls.push('disconnect');
  Coaches.edit(coach.id);
  const html = field('modal').innerHTML;
  assert.match(html, /id="coach-discord-id"/);
  assert.match(html, /id="coach-calLink" value="https:\/\/cal\.com\/alex\/coaching"/);
  assert.match(html, /value="public-alex" selected/);
  assert.match(html, /Schedule synced from alex/);
  field('coach-name').value = coach.name;
  field('coach-calLink').value = calLink;
  field('coach-publicCoachId').value = coach.publicCoachId;
  field('coach-discord-id').value = userId;
  await Coaches.save(coach.id);
  const [saved] = saves[0].coaches;
  assert.equal(saved.discordId, userId);
  assert.equal(saved.calLink, calLink);
  assert.equal(saved.publicCoachId, 'public-alex');
  assert.equal(Cal.connections[coach.id], connection);
  assert.deepEqual(calls, []);
});

test('legacy Discord IDs prefill the editor until explicitly cleared', async () => {
  const { Coaches, DB, field, saves } = harness();
  for (const discord of [userId, `<@${userId}>`]) {
    const coach = { id: 'legacy', name: 'Sam', discord };
    DB.coaches = [coach];
    Coaches.edit(coach.id);
    assert.match(field('modal').innerHTML, new RegExp(`id="coach-discord-id"[^>]*value="${userId}"`));
    field('coach-name').value = coach.name;
    field('coach-discord').value = discord;
    field('coach-discord-id').value = '';
    await Coaches.save(coach.id);
    assert.equal(saves.at(-1).coaches[0].discordId, '');
    assert.equal(coach.discord, discord);
    assert.equal(Coaches.discordIdFor(coach), '');
  }
  assert.equal(Coaches.discordIdFor({ discord: 'sam.coaches' }), '');
});

test('invalid IDs and malformed mentions cannot overwrite a saved coach', async () => {
  const { Coaches, DB, field, saves } = harness();
  const coach = { id: 'coach', name: 'Sam', discordId: userId };
  DB.coaches.push(coach);
  field('coach-name').value = 'Sam';
  const input = field('coach-discord-id');
  for (const value of ['sam', '1234567890123456', '123456789012345678901', `<@${userId}`, `${userId}>`, `<@&${userId}>`]) {
    input.value = value;
    await Coaches.save(coach.id);
    assert.equal(input.reported, true);
    assert.equal(coach.discordId, userId);
  }
  assert.equal(saves.length, 0);
});

test('initial coach creation validates the optional Discord ID before selecting the profile', () => {
  const { Access, DB, field, saves } = harness();
  Access.addCoachForm();
  assert.match(field('access-gate').innerHTML, /id="new-coach-discord-id"/);
  field('new-coach-name').value = 'Kim';
  const input = field('new-coach-discord-id');
  input.value = '@everyone';
  Access.createCoach({ preventDefault() {} });
  assert.equal(input.reported, true);
  assert.equal(DB.coaches.length, 0);
  input.value = `<@${userId}>`;
  Access.createCoach({ preventDefault() {} });
  assert.equal(saves[0].coaches[0].discordId, userId);
  assert.equal(Access.current().discordId, userId);
});

test('session reminders follow the assigned coach unless a coach is selected for that session', () => {
  const { Access, Business, Coaches, DB, field, saves } = harness();
  const assigned = { id: 'assigned', name: 'Alex', discordId: userId };
  const alternate = { id: 'alternate', name: 'Sam' };
  DB.coaches.push(assigned, alternate);
  Access.currentCoachId = alternate.id;
  DB.clients.push({ id: 'player', coachId: assigned.id });
  DB.scheduled.push({ id: 'from-discord', clientId: 'player', date: '2099-01-01', time: '18:00' });
  field('sc-client').value = 'player';
  field('sc-date').value = '2099-01-02';
  field('sc-time').value = '18:00';
  Business.scheduleEdit();
  assert.match(field('sc-reminder').textContent, /Alex/);
  field('sc-coach').value = alternate.id;
  field('sc-coach').onchange();
  assert.match(field('sc-reminder').textContent, /Discord user ID.*Sam/);
  field('sc-repeat').value = '2';
  Business.scheduleSave();
  const [existing, first, second] = saves.at(-1).scheduled;
  assert.equal(existing.coachId, undefined);
  assert.equal(Coaches.forSession(existing), assigned);
  assert.equal(first.coachId, alternate.id);
  assert.equal(second.coachId, alternate.id);
  assert.equal(Coaches.metrics(assigned).upcoming.length, 1);
  assert.equal(Coaches.metrics(alternate).upcoming.length, 2);
  Business.scheduleEdit(first.id);
  assert.match(field('modal').innerHTML, /value="alternate" selected/);
  field('sc-coach').value = '';
  Business.scheduleSave(first.id);
  assert.equal(Coaches.forSession(DB.scheduled[1]), assigned);
  assert.equal(Coaches.forSession(DB.scheduled[2]), alternate);
});

test('unrelated saves leave unassigned bookings alone and rescheduling replaces an imported start', async () => {
  const { Access, Business, Coaches, DB, field } = harness();
  Access.currentCoachId = 'operator';
  DB.coaches.push({ id: 'operator', name: 'Sam', discordId: userId });
  DB.clients.push({ id: 'player' });
  const startAt = '2031-08-20T19:00:00Z';
  const booking = { id: 'cal', clientId: 'player', startAt, date: '2031-08-20', time: '19:00', timeZone: 'UTC' };
  DB.scheduled.push(booking);
  field('coach-name').value = 'Another coach';
  await Coaches.save();
  assert.equal(DB.clients[0].coachId, undefined);
  assert.equal(booking.coachId, undefined);
  assert.equal(Coaches.forSession(booking), undefined);
  field('sc-client').value = booking.clientId;
  field('sc-date').value = booking.date;
  field('sc-time').value = booking.time;
  field('sc-coach').value = 'operator';
  Business.scheduleSave(booking.id);
  assert.equal(booking.startAt, startAt);
  field('sc-time').value = '20:30';
  Business.scheduleSave(booking.id);
  assert.equal(booking.startAt, undefined);
  assert.equal(booking.time, '20:30');
});

test('a Cal.com guest booking shows its coach and reminder without a linked player', () => {
  const { Business, Coaches, DB, field } = harness({ remote: true });
  const coach = { id: 'alex', name: 'Alex', discordId: userId };
  DB.coaches.push(coach);
  const booking = {
    id: 'cal-guest', calUid: 'guest', source: 'cal', coachId: coach.id, clientId: '',
    guestName: 'Player', date: '2099-08-20', time: '19:00', startAt: '2099-08-20T19:00:00Z',
  };
  DB.scheduled.push(booking, { ...booking, id: 'hidden', hidden: true }, { ...booking, id: 'cancelled', cancelled: true });
  assert.equal(Coaches.metrics(coach).upcoming.length, 1);
  const availability = {};
  field('modal').querySelector = () => availability;
  field('sc-coach').value = coach.id;
  field('sc-time').value = booking.time;
  Business.scheduleEdit(booking.id);
  assert.match(field('modal').innerHTML, /value="alex" selected/);
  assert.match(field('modal').innerHTML, /id="sc-time"[^>]*disabled/);
  assert.match(field('sc-reminder').textContent, /Alex.*DM/);
  assert.equal(availability.hidden, true);
});
