import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { OVERWATCH_CATALOG } from '../apps/shared/overwatch-catalog.mjs';

const files = ['store', 'ui', 'deadlock', 'clients', 'waitlist', 'tracker', 'matches', 'mechanics', 'progress'];
const scripts = await Promise.all([
  readFile(new URL('../apps/shared/deadlock-catalog.js', import.meta.url), 'utf8'),
  readFile(new URL('../apps/shared/valorant-catalog.js', import.meta.url), 'utf8'),
  readFile(new URL('../apps/shared/apex-catalog.js', import.meta.url), 'utf8'),
  ...files.map(file => readFile(new URL('../apps/hq/js/' + file + '.js', import.meta.url), 'utf8')),
]);

function harness() {
  const fields = {};
  const field = id => fields[id] ||= { value: '', focus() {} };
  const context = vm.createContext({
    document: { getElementById: field, addEventListener() {}, querySelectorAll: () => [] },
    localStorage: { getItem: () => null }, Access: { currentCoachId: 'coach' },
    setTimeout() {}, clearTimeout() {}, requestAnimationFrame: fn => fn(),
  });
  const hq = vm.runInContext(scripts.join('\n') +
    '\n({ DB, UI, Clients, Waitlist, Mechanics, Deadlock, Valorant, Apex, Matches, Tracker, Progress })', context);
  Object.assign(hq.UI, {
    modal(html) { hq.modal = html; }, refresh() {}, updateClientPill() {}, closeModal() {}, toast() {},
  });
  hq.Mechanics.loadCatalog(OVERWATCH_CATALOG);
  hq.Matches.loadCatalog(OVERWATCH_CATALOG);
  const dl = { id: 'dl', game: 'Deadlock', name: 'A', heroes: [{ name: 'Haze', main: true }], rank: 'Oracle 6' };
  const ow = { id: 'ow', game: 'Overwatch 2', name: 'B', heroes: [{ name: 'Tracer' }], rank: 'Diamond 3' };
  hq.DB.clients.push(dl, ow);
  hq.DB.activeClientId = dl.id;
  return { hq, dl, ow, field, context };
}

for (const [game, rank, heroes] of [
  ['Deadlock', 'Oracle VI', ['Mo & Krill', 'Haze']],
  ['Overwatch', 'Emerald 2', ['Lucio', 'Jetpack Cat', 'D.Mon']],
  ['Valorant', 'Ascendant 3', ['Deadlock', 'Jett', 'KAY/O']],
  ['Apex Legends', 'Apex Predator', ['Wraith', 'Mirage', 'Ash']],
]) {
  test(`converting an applicant for ${game} fills the hero pool without guessing a main`, async () => {
    const { hq: { DB, UI, Waitlist, Mechanics }, context } = harness();
    context.App = { nav() {} };
    Waitlist.items = [{ id: 'applicant', game, rank, role: heroes.join(', ') }];
    Waitlist.quickUpdate = async () => {};
    let conversion;
    UI.confirm = (_, accept) => { conversion = accept(); };
    Waitlist.convert('applicant');
    await conversion;
    const client = DB.clients.at(-1);
    assert.equal(client.rank, rank);
    assert.deepEqual(Array.from(Mechanics.poolFor(client), hero => hero.name), heroes);
    assert.deepEqual(Array.from(client.heroes, hero => [hero.name, hero.main]), heroes.map(name => [name, false]));
  });
}

test('HQ shows the requested focus on leads and carries it into client notes', async () => {
  const { hq, context } = harness();
  const { DB, UI, Waitlist } = hq;
  const lead = { id: 'applicant', game: 'Overwatch', coachingFocus: 'Both', goals: 'Review duels' };
  Waitlist.items = [lead];
  assert.match(Waitlist.card(lead), /Coaching focus: Mechanics and gamesense/);
  assert.doesNotMatch(Waitlist.card({ id: 'legacy' }), /Coaching focus/);
  Waitlist.edit(lead.id);
  assert.match(hq.modal, /Coaching focus: Mechanics and gamesense/);
  context.App = { nav() {} };
  Waitlist.quickUpdate = async () => {};
  let conversion;
  UI.confirm = (_, accept) => { conversion = accept(); };
  Waitlist.convert(lead.id);
  await conversion;
  assert.equal(DB.clients.at(-1).notes, 'Coaching focus: Mechanics and gamesense\nReview duels');
});

test('Overwatch application ranks follow HQ progress order', () => {
  const { hq: { Progress }, ow } = harness();
  const { heroes, tiers, divisions, unranked } = OVERWATCH_CATALOG;
  assert.equal(new Set(heroes.map(h => h.name)).size, 55);
  const ranks = tiers.flatMap(tier => divisions.map(d => `${tier} ${d}`));
  assert.equal(ranks.length, 45);
  assert.equal(Progress.rankToNum(unranked, ow), null);
  ranks.forEach((rank, i) => assert.equal(Progress.rankToNum(rank, ow), i * 100, rank));
});

test('Deadlock catalog contains distinct heroes and all 66 ranked divisions in ascending order', () => {
  const { hq: { Deadlock, Progress, UI }, dl, ow } = harness();
  assert.equal(new Set(Deadlock.heroes.map(h => h.name)).size, 44);
  assert.equal(Deadlock.ranks.length, 66);
  Deadlock.ranks.forEach((rank, i) => assert.equal(Progress.rankToNum(rank, dl), i + 1));
  assert.equal(Progress.rankToNum('initiate 1', dl), 1);
  assert.equal(Progress.rankToNum('Eternus VI', dl), 66);
  assert.equal(Progress.rankToNum('Oracle 6', dl) + 1, Progress.rankToNum('Phantom I', dl));
  assert.equal(Progress.rankToNum('Obscurus', dl), null);
  assert.equal(Progress.rankToNum('Diamond 3', dl), null);
  assert.ok(Progress.rankToNum('Diamond 3', ow) < Progress.rankToNum('Diamond 2', ow));
  assert.match(UI.rankField('rank', dl, 'Archon IV'), /<option selected>Archon IV</);
  assert.doesNotMatch(UI.rankField('rank', dl, '<img>'), /<img>/);
});

test('editing a different client uses their game and keeps hero changes private until save', () => {
  const { hq, dl, ow, field } = harness();
  const { Clients } = hq;
  hq.DB.activeClientId = ow.id;
  Clients.edit(dl.id);
  assert.match(hq.modal, /<option selected>Oracle VI</);
  assert.match(hq.modal, /Mo &amp; Krill/);
  Clients.editHero('Haze', 'remove');
  Clients.editHero('Wraith', 'add');
  assert.equal(dl.heroes[0].name, 'Haze');
  Clients.edit(dl.id);
  Clients.editHero('Mo & Krill', 'add');
  Clients.editHero('Mo & Krill', 'main');
  field('c-name').value = dl.name;
  field('c-game').value = dl.game;
  field('c-rank').value = 'Phantom I';
  Clients.save(dl.id);
  assert.equal(dl.rank, 'Phantom I');
  assert.deepEqual(Array.from(dl.heroes, h => [h.name, h.main]), [['Haze', true], ['Mo & Krill', true]]);
  Clients.edit(ow.id);
  assert.match(hq.modal, /<option selected>Diamond 3</);
  assert.doesNotMatch(hq.modal, /Eternus VI|Mo &amp; Krill/);
  field('c-rank').value = ow.rank;
  Clients.changeGame('Deadlock');
  assert.match(field('c-rank').outerHTML, /Eternus VI/);
  assert.match(field('c-heroes').innerHTML, /Nurse Harrow/);
  Clients.changeGame('Overwatch 2');
  assert.match(field('c-rank').outerHTML, /Diamond 3/);
  assert.match(field('c-heroes').innerHTML, /Tracer/);
  assert.doesNotMatch(field('c-heroes').innerHTML, /Nurse Harrow/);
});

test('Overwatch editor shares application options, handles both names and keeps prior ranks and mains', () => {
  const { hq, ow, field } = harness();
  const { Clients, Tracker } = hq;
  Clients.edit();
  assert.equal((hq.modal.match(/<optgroup label=/g) || []).length, 12);
  for (const { name } of OVERWATCH_CATALOG.heroes) assert.ok(hq.modal.includes(`value="${name}"`), name);
  ow.game = 'Overwatch';
  ow.rank = 'Legacy <GM>';
  ow.heroes.push({ name: 'Haze', main: true });
  Clients.edit(ow.id);
  assert.match(hq.modal, /<option selected>Overwatch 2</);
  assert.match(hq.modal, /<option selected>Legacy &lt;GM&gt;</);
  assert.doesNotMatch(hq.modal, /Haze|<option value="Tracer"/);
  Clients.editHero('Jetpack Cat', 'add');
  Clients.editHero('Jetpack Cat', 'add');
  Clients.editHero('Jetpack Cat', 'main');
  Clients.editHero('Tracer', 'remove');
  assert.equal(ow.heroes[0].name, 'Tracer');
  field('c-name').value = ow.name;
  field('c-game').value = 'Overwatch 2';
  field('c-rank').value = 'Emerald 1';
  Clients.save(ow.id);
  assert.equal(ow.game, 'Overwatch');
  assert.equal(ow.rank, 'Emerald 1');
  assert.deepEqual(Array.from(ow.heroes, h => [h.name, h.main]), [['Haze', true], ['Jetpack Cat', true]]);
  assert.match(Tracker.dashboardHtml(ow), /Overwatch hero pool[\s\S]*Jetpack Cat[\s\S]*Main/);
  assert.doesNotMatch(Tracker.dashboardHtml(ow), /Haze/);
  Clients.edit(ow.id);
  Clients.changeGame('Deadlock');
  assert.match(field('c-heroes').innerHTML, /Haze/);
  assert.doesNotMatch(field('c-heroes').innerHTML, /Jetpack Cat/);
  field('c-game').value = 'Deadlock';
  field('c-rank').value = 'Oracle I';
  Clients.save(ow.id);
  Clients.edit(ow.id);
  Clients.changeGame('Overwatch 2');
  assert.match(field('c-rank').outerHTML, /<option selected>Emerald 1</);
  Clients.changeGame('CS2');
  assert.match(field('c-rank').outerHTML, /<input id="c-rank"/);
  assert.equal(field('c-heroes').innerHTML, '');
});

test('Apex and Deadlock keep separate mains and removals for Mirage and Wraith', () => {
  const { hq, dl, field } = harness();
  const { Clients, Mechanics } = hq;
  dl.heroes = [{ name: 'Mirage', main: true }, { name: 'Wraith', main: false }];
  Clients.edit(dl.id);
  field('c-name').value = dl.name;
  field('c-rank').value = 'Oracle VI';
  field('c-game').value = 'Apex Legends';
  Clients.changeGame('Apex Legends');
  assert.match(field('c-heroes').innerHTML, /Add a Legend/);
  for (const name of ['Mirage', 'Wraith', 'Wraith']) Clients.editHero(name, 'add');
  Clients.editHero('Wraith', 'main');
  field('c-rank').value = 'Master';
  Clients.save(dl.id);
  const pool = game => Array.from(Mechanics.poolFor({ ...dl, game }), h => [h.name, h.main]);
  assert.deepEqual(pool('Apex Legends'), [['Mirage', false], ['Wraith', true]]);
  assert.deepEqual(pool('Deadlock'), [['Mirage', true], ['Wraith', false]]);
  Mechanics.toggleMain('Mirage');
  Mechanics.removeHero('Wraith');
  assert.deepEqual(pool('Apex Legends'), [['Mirage', true]]);
  assert.deepEqual(pool('Deadlock'), [['Mirage', true], ['Wraith', false]]);
  Mechanics.addHero('Wraith');
  assert.deepEqual(pool('Apex Legends'), [['Mirage', true], ['Wraith', false]]);
  assert.deepEqual(pool('Overwatch'), []);
});

test('Apex classes, standalone ranks, match logs and progression use the shared catalog', () => {
  const { hq, field, context } = harness();
  const { DB, Clients, Apex, Mechanics, Progress, Tracker, Matches, UI } = hq;
  const c = { id: 'apex', game: 'Apex Legends', name: 'Test', rank: 'Apex Predator', heroes: [] };
  DB.clients.push(c);
  DB.activeClientId = c.id;
  assert.equal(new Set(Apex.heroes.map(h => h.name)).size, 28);
  assert.equal(Apex.roles.length, 5);
  assert.equal(Apex.ranks.length, 26);
  Apex.ranks.forEach((rank, i) => assert.equal(Progress.rankToNum(rank, c), i + 1));
  assert.equal(Progress.rankToNum('Unranked', c), null);
  assert.equal(Progress.rankToNum('Diamond 1', c), 24);
  assert.equal(Progress.rankToNum('Master', c), 25);
  Clients.edit(c.id);
  assert.equal((hq.modal.match(/>Apex Predator</g) || []).length, 1);
  assert.match(hq.modal, /<option selected>Apex Predator</);
  assert.doesNotMatch(hq.modal, /Master IV|>Tracer<|>Haze<|>Jett</);
  Mechanics.addHero('Axle');
  assert.match(Tracker.dashboardHtml(c), /Apex Legends pool[\s\S]*Axle/);
  const view = {};
  UI.renderers.mechanics(view);
  assert.match(view.innerHTML, /Skirmisher/);
  assert.doesNotMatch(view.innerHTML, /Haze|Tracer|Jett/);
  field('m-role').value = 'Recon';
  Matches.edit();
  assert.match(hq.modal, /Rookie IV/);
  assert.match(field('m-role-heroes').innerHTML, /Sparrow/);
  assert.doesNotMatch(field('m-role-heroes').innerHTML, /Wraith|Tracer/);
  const row = Matches.parseBulkLine('2026-12-01\tW\tOlympus\trecon\tbloodhound\tdiamond2\tDiamond 1');
  assert.equal(row.heroes[0], 'Bloodhound');
  assert.equal(row.role, 'Recon');
  assert.equal(row.rankBefore, 'Diamond II');
  DB.matches.push({ ...row, clientId: c.id }, { ...row, clientId: c.id, rankAfter: 'Master' });
  let ticks;
  context.Telemetry = { drawChart(id, data, labels) {
    if (id === 'pg-rank') ticks = Array.from(data, d => labels[d.y - 1]);
  } };
  Progress.renderClientView({}, c);
  assert.deepEqual(ticks, ['Diamond I', 'Master']);
});

test('Valorant agents, role filters, match ranks and progress stay separate from the other games', () => {
  const { hq, field, context } = harness();
  const { DB, Clients, Valorant, Mechanics, Progress, Tracker, Matches, UI } = hq;
  const c = { id: 'val', game: 'Valorant', name: 'Test', rank: 'Radiant',
    heroes: [{ name: 'Haze' }, { name: 'Tracer' }, { name: 'KAY/O', main: true }] };
  DB.clients.push(c);
  DB.activeClientId = c.id;
  assert.equal(new Set(Valorant.heroes.map(h => h.name)).size, 30);
  assert.equal(Valorant.ranks.length, 25);
  Valorant.ranks.forEach((rank, i) => assert.equal(Progress.rankToNum(rank, c), i + 1));
  assert.equal(Progress.rankToNum('Unranked', c), null);
  assert.equal(Progress.rankToNum('Grandmaster 3', c), null);
  Clients.edit(c.id);
  assert.equal((hq.modal.match(/>Radiant</g) || []).length, 1);
  assert.match(hq.modal, /<option selected>Radiant</);
  assert.match(hq.modal, /<optgroup label="Sentinel">/);
  assert.doesNotMatch(hq.modal, /Radiant 1|>Haze<|>Tracer<|Champion 5/);
  Clients.editHero('Jett', 'add');
  Clients.editHero('Jett', 'main');
  field('c-name').value = c.name;
  field('c-game').value = c.game;
  field('c-rank').value = 'Gold 1';
  Clients.save(c.id);
  assert.equal(Mechanics.profile(c).poolWeight, 4);
  assert.deepEqual(Array.from(Mechanics.poolFor(c), h => h.name), ['KAY/O', 'Jett']);
  assert.equal(Mechanics.poolFor({ ...c, game: 'Deadlock' })[0].name, 'Haze');
  assert.equal(Mechanics.poolFor({ ...c, game: 'Overwatch' })[0].name, 'Tracer');
  assert.match(Tracker.dashboardHtml(c), /Valorant agent pool/);
  const view = {};
  UI.renderers.mechanics(view);
  assert.match(view.innerHTML, /Hush/);
  assert.doesNotMatch(view.innerHTML, /Tracer|Haze/);
  field('m-role').value = 'Initiator';
  Matches.edit();
  assert.match(hq.modal, /Immortal 3/);
  assert.match(field('m-role-heroes').innerHTML, /KAY\/O/);
  assert.doesNotMatch(field('m-role-heroes').innerHTML, /Jett|Tracer/);
  const row = Matches.parseBulkLine('2026-12-01\tW\tAscent\tduelist\tjett\tgold1\tgold 2');
  assert.equal(row.heroes[0], 'Jett');
  assert.equal(row.role, 'Duelist');
  DB.matches.push({ ...row, clientId: c.id }, { ...row, clientId: c.id, rankAfter: 'Radiant' });
  let ticks;
  context.Telemetry = { drawChart(id, data, labels) {
    if (id === 'pg-rank') ticks = Array.from(data, d => labels[d.y - 1]);
  } };
  Progress.renderClientView({}, c);
  assert.deepEqual(ticks, ['Gold 2', 'Radiant']);
});

test('Overwatch match ranks, chart labels and profile snapshots follow the selected client', () => {
  const { hq, ow, context, field } = harness();
  const { DB, Matches, Progress, Tracker } = hq;
  ow.trackerStats = { rank: 'Master 2' };
  Tracker.snapshotEdit(ow.id);
  assert.match(hq.modal, /<select id="ts-rank">[\s\S]*<option selected>Master 2</);
  DB.matches.push({ clientId: ow.id, id: 'first', result: 'Win', rankBefore: 'Emerald 1', rankAfter: 'Diamond 5' },
    { clientId: ow.id, id: 'second', result: 'Win', rankAfter: 'Grandmaster 1' });
  field('m-role').value = 'Support';
  Matches.edit('first');
  assert.match(hq.modal, /<option selected>Emerald 1</);
  assert.match(hq.modal, /<option selected>Diamond 5</);
  assert.match(field('m-role-heroes').innerHTML, /Jetpack Cat/);
  assert.doesNotMatch(field('m-role-heroes').innerHTML, /Haze|Tracer/);
  let ticks;
  context.Telemetry = { drawChart(id, data, labels) {
    if (id === 'pg-rank') ticks = Array.from(data, d => labels[d.y - 1]);
  } };
  Progress.renderClientView({}, ow);
  assert.deepEqual(ticks, ['Diamond 5', 'Grandmaster 1']);
});

test('Mechanics and dashboard isolate hero pools across games without deleting saved entries', () => {
  const { hq: { DB, Mechanics, Tracker, UI }, dl, ow } = harness();
  dl.heroes.push({ name: 'Tracer' });
  Mechanics.addHero('mo & krill');
  Mechanics.addHero('MO & KRILL');
  Mechanics.addHero('Genji');
  assert.equal(dl.heroes.length, 3);
  assert.equal(Mechanics.profile(dl).poolWeight, 3);
  assert.ok(Object.values(Mechanics.profile(dl).pct).every(Number.isFinite));
  const view = {};
  UI.renderers.mechanics(view);
  assert.match(view.innerHTML, /Mo &amp; Krill/);
  assert.doesNotMatch(view.innerHTML, /Tracer|Genji/);
  assert.doesNotMatch(Tracker.dashboardHtml(dl), /Overwatch|Tracer/);
  DB.activeClientId = ow.id;
  UI.renderers.mechanics(view);
  assert.match(view.innerHTML, /Tracer/);
  assert.doesNotMatch(view.innerHTML, /Mo &amp; Krill/);
  assert.equal(Mechanics.profile(dl).poolWeight, 3);
  assert.equal(Mechanics.poolFor({ ...dl, game: ow.game })[0].name, 'Tracer');
});

test('Deadlock match import, edit and rank chart follow the match owner and preserve custom fields', () => {
  const { hq, dl, ow, field, context } = harness();
  const { DB, Matches, Progress } = hq;
  const row = Matches.parseBulkLine('2026-11-20\tW\tCustom\tFlex\tmo & krill\tOracle 6\tphantom i');
  assert.equal(row.heroes[0], 'Mo & Krill');
  assert.equal(row.rankBefore, 'Oracle VI');
  assert.equal(row.rankAfter, 'Phantom I');
  DB.matches.push({ ...row, id: 'm', clientId: dl.id, mode: 'Ranked' },
    { ...row, clientId: dl.id, date: '2026-11-21', rankAfter: 'Phantom II' });
  DB.activeClientId = ow.id;
  const charts = {};
  context.Telemetry = { drawChart: (id, data, labels) => { charts[id] = data.map(d => labels?.[d.y - 1]); } };
  Progress.renderClientView({}, dl);
  assert.deepEqual(Array.from(charts['pg-rank']), ['Phantom I', 'Phantom II']);
  Matches.edit('m');
  assert.match(hq.modal, /<option selected>Phantom I</);
  assert.match(hq.modal, /id="m-map" value="Custom"/);
  assert.match(field('m-role-heroes').innerHTML, /Mo &amp; Krill/);
  assert.doesNotMatch(field('m-role-heroes').innerHTML, /Tracer/);
  for (const key of ['role', 'map', 'rankBefore', 'rankAfter']) field('m-' + key).value = row[key];
  Matches.toggleFormHero('Abrams');
  Matches.save('m');
  assert.equal(DB.matches[0].mode, 'Ranked');
  assert.deepEqual(Array.from(DB.matches[0].heroes), ['Mo & Krill', 'Abrams']);
  field('m-role').value = 'Damage';
  Matches.edit();
  assert.match(hq.modal, /<select id="m-rankBefore"/);
  assert.match(field('m-role-heroes').innerHTML, /Tracer/);
  assert.doesNotMatch(field('m-role-heroes').innerHTML, /Mercy|Haze/);
});
