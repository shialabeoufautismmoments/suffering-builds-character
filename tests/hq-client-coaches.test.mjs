import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const scripts = await Promise.all(['access', 'store', 'ui', 'clients', 'coaches', 'sessions'].map(name =>
  readFile(new URL(`../apps/hq/js/${name}.js`, import.meta.url), 'utf8')
));

function harness() {
  const fields = {};
  const field = id => fields[id] ||= { value: '' };
  const checked = [];
  const saves = [];
  const game = { isClient: () => false };
  const hq = vm.runInNewContext(scripts.join('\n') + '\n({ DB, UI, Access, Coaches, Clients, Sessions, clientCoachIds })', {
    document: {
      getElementById: field, addEventListener() {},
      querySelectorAll: selector => selector === '.client-coach-check:checked' ? checked : [],
    },
    localStorage: { getItem: () => null, setItem() {} },
    Deadlock: game, Valorant: game, Apex: game, Cal: { connections: {}, bookingUrl: () => '', isRemote: () => false, configured: () => false },
    Mechanics: { catalogFor: () => null, isOverwatch: () => false, usesOverwatchProfile: () => false },
    setTimeout: callback => callback(), clearTimeout() {},
    window: { api: { saveStore: async data => saves.push(JSON.parse(data)) } },
  });
  Object.assign(hq.UI, {
    modal(html) { field('modal').innerHTML = html; }, closeModal() {}, refresh() {}, updateClientPill() {}, toast() {},
    confirm(message, accept) { field('confirmation').textContent = message; accept(); },
  });
  hq.DB.coaches.push({ id: 'a', name: 'Alex' }, { id: 'b', name: 'Bea' }, { id: 'c', name: 'Cam <C>' });
  hq.Access.currentCoachId = 'b';
  return { ...hq, field, checked, saves };
}

test('client editor keeps the primary first, supports additional coaches and explicit unassignment', () => {
  const { Clients, DB, field, checked, saves } = harness();
  Clients.edit();
  assert.match(field('modal').innerHTML, /class="client-coach-check" value="b" checked/);
  const picker = field('c-coachId');
  picker.value = 'b';
  checked.push({ value: 'a' }, { value: 'b' });
  Clients.updatePrimaryCoach();
  assert.equal(picker.disabled, false);
  assert.match(picker.innerHTML, /value="b" selected/);
  assert.doesNotMatch(picker.innerHTML, /value="c"/);
  field('c-name').value = 'Player';
  field('c-game').value = 'CS2';
  Clients.save();
  const [client] = DB.clients;
  assert.deepEqual(saves.at(-1).clients[0].coachIds, ['b', 'a']);
  assert.equal(client.coachId, 'b');
  Clients.edit(client.id);
  assert.equal(field('modal').innerHTML.match(/class="client-coach-check" value="\w" checked/g).length, 2);
  picker.value = 'a';
  Clients.save(client.id);
  assert.deepEqual(saves.at(-1).clients[0].coachIds, ['a', 'b']);
  assert.equal(client.coachId, 'a');
  checked.shift();
  Clients.updatePrimaryCoach();
  assert.equal(picker.disabled, true);
  assert.match(picker.innerHTML, /value="b" selected/);
  checked.pop();
  Clients.updatePrimaryCoach();
  assert.match(picker.innerHTML, /Unassigned/);
  Clients.save(client.id);
  assert.deepEqual(saves.at(-1).clients[0].coachIds, []);
  assert.equal(client.coachId, '');
  Clients.edit(client.id);
  assert.doesNotMatch(field('modal').innerHTML, /class="client-coach-check" value="\w" checked/);
});

test('secondary coaches see shared clients on active and archived rosters alongside legacy assignments', () => {
  const { Access, Clients, Coaches, DB, clientCoachIds, field } = harness();
  const shared = { id: 'shared', name: 'Shared', coachId: 'c', coachIds: ['b', 'c', 'b', ''] };
  DB.clients.push(shared, { id: 'legacy', coachId: 'b', name: 'Legacy' },
    { id: 'past', name: 'Archived', coachIds: ['a', 'b'], archivedAt: '2026-01-01' });
  assert.deepEqual(Array.from(clientCoachIds(shared)), ['c', 'b']);
  assert.match(Clients.cardHtml(shared), /Cam &lt;C&gt; \(primary\), Bea/);
  Clients.setMyClientsOnly(true);
  assert.deepEqual(Array.from(Clients.visibleClients(), c => c.id), ['shared', 'legacy']);
  assert.deepEqual(Array.from(Clients.visibleClients({ archived: true }), c => c.id), ['past']);
  Coaches.showClients('b');
  assert.match(field('modal').innerHTML, /Shared/);
  assert.doesNotMatch(field('modal').innerHTML, /Archived/);
  Access.currentCoachId = 'a';
  assert.equal(Clients.visibleClients().length, 0);
  Clients.edit('legacy');
  assert.match(field('modal').innerHTML, /class="client-coach-check" value="b" checked/);
});

test('shared client metrics count revenue and default sessions once and preserve per-session attribution', () => {
  const { Coaches, DB, Sessions, saves } = harness();
  const [primary, secondary] = DB.coaches;
  DB.clients.push({ id: 'player', coachId: 'a', coachIds: ['a', 'b'], packages: [{ price: 100, paid: true }, { price: 20 }] });
  DB.activeClientId = 'player';
  DB.sessions.push({ id: 'legacy', clientId: 'player' });
  DB.scheduled.push({ clientId: 'player', date: '2099-01-01' }, { clientId: 'player', coachId: 'b', date: '2099-01-02' });
  Sessions.save();
  const [legacy, logged] = saves.at(-1).sessions;
  assert.equal(legacy.coachId, undefined);
  assert.equal(logged.coachId, 'b');
  const a = Coaches.metrics(primary);
  const b = Coaches.metrics(secondary);
  assert.deepEqual([a.clients.length, b.clients.length], [1, 1]);
  assert.deepEqual([a.collected, b.collected, a.outstanding, b.outstanding], [100, 0, 20, 0]);
  assert.deepEqual([a.upcoming.length, b.upcoming.length], [1, 1]);
  assert.deepEqual(Array.from(a.sessions, s => s.id), ['legacy']);
  assert.deepEqual(Array.from(b.sessions, s => s.id), [logged.id]);
  const view = {};
  Coaches.render(view);
  assert.match(view.innerHTML, /Assigned clients<\/div><div class="value">1<\/div>/);
});

test('removing a coach promotes a remaining coach before using the sole-client fallback', () => {
  const { Access, Coaches, DB, field, saves } = harness();
  DB.clients.push(
    { id: 'shared', coachId: 'b', coachIds: ['b', 'c'] },
    { id: 'archived', coachId: 'c', coachIds: ['c', 'b', 'a'], archivedAt: '2026-01-01' },
    { id: 'solo', coachId: 'b' },
    { id: 'unassigned' },
  );
  DB.teams.push({ id: 'team', coachIds: ['c', 'b'] });
  Coaches.remove('b');
  assert.match(field('confirmation').textContent, /1 client with no other coach will move to Alex/);
  const { clients, teams } = saves.at(-1);
  assert.deepEqual(clients.map(c => c.coachIds), [['c'], ['c', 'a'], ['a'], undefined]);
  assert.deepEqual(clients.map(c => c.coachId), ['c', 'c', 'a', undefined]);
  assert.deepEqual(teams[0].coachIds, ['c']);
  assert.equal(Access.currentCoachId, 'a');
});
