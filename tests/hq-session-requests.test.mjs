import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const scripts = await Promise.all(['access', 'store', 'ui', 'clients', 'coaches', 'sessions', 'business', 'today', 'waitlist'].map(name =>
  readFile(new URL(`../apps/hq/js/${name}.js`, import.meta.url), 'utf8')));

function harness() {
  const fields = {};
  const field = id => fields[id] ||= { value: '', dataset: {}, querySelector: () => ({}) };
  const toasts = [];
  const game = { isClient: () => false };
  const hq = vm.runInNewContext(scripts.join('\n') + '\n({ DB, UI, Access, Business, Sessions, Today, Waitlist })', {
    document: { getElementById: field, addEventListener() {}, querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem() {} },
    Deadlock: game, Valorant: game, Apex: game, Cal: { configured: () => false }, App: { nav() {} },
    Mechanics: { catalogFor: () => null, isOverwatch: () => false, usesOverwatchProfile: () => false },
    setTimeout: callback => callback(), clearTimeout() {},
    window: { api: { saveStore: async () => {} } },
  });
  Object.assign(hq.UI, {
    modal(html) { field('modal').innerHTML = html; delete field('sc-client').dataset.requestId; },
    closeModal() {}, refresh() {}, updateClientPill() {}, toast: message => toasts.push(message), confirm: (message, accept) => accept(),
  });
  hq.Sessions.showAvailability = () => {};
  hq.DB.coaches.push({ id: 'a', name: 'Alex' }, { id: 'b', name: 'Bea' });
  const schedule = (clientId, requestId, repeat, date = '2099-01-01') => {
    hq.Today.sessionRequestSchedule(clientId, requestId);
    Object.assign(field('sc-client'), { value: clientId });
    Object.assign(field('sc-date'), { value: date });
    field('sc-repeat').value = String(repeat);
    hq.Business.scheduleSave('');
  };
  return { ...hq, field, toasts, schedule };
}

test('a block of sessions can be scheduled in parts, and reopens when one is removed', () => {
  const { DB, Business, field, toasts, schedule } = harness();
  const request = { id: 'r1', status: 'open', sessionCount: 5, purchasePackage: true, packageName: 'Tank', coachId: 'b' };
  DB.clients.push({ id: 'c1', name: 'Player', coachId: 'a', sessionRequests: [request] });
  assert.equal(Business.requestReady(request), false, 'not before payment');
  assert.equal(Business.requestLabel(request), '5 sessions · Tank · Not paid yet');
  request.paidAt = '2026-12-20';

  schedule('c1', 'r1', 2);
  assert.match(field('modal').innerHTML, /id="sc-repeat" type="number" value="5" min="1" max="5"/);
  assert.match(field('modal').innerHTML, /value="b" selected>Bea/, 'the coach whose sessions were bought');
  assert.deepEqual([DB.scheduled.length, request.status, Business.requestRemaining(request)], [2, 'open', 3]);
  assert.deepEqual(Array.from(DB.scheduled, s => s.date), ['2099-01-01', '2099-01-08']);
  schedule('c1', 'r1', 4);
  assert.match(toasts.at(-1), /Enter 1 to 3/);
  schedule('c1', 'r1', 3, '2099-02-01');
  assert.deepEqual([DB.scheduled.length, request.status], [5, 'scheduled']);
  Business.scheduleRemove(DB.scheduled.at(-1).id);
  assert.deepEqual([DB.scheduled.length, request.status, Business.requestLabel(request)], [2, 'open', '5 sessions · Tank · Paid on Stripe · 2 scheduled']);
});

test('older requests count as one session', () => {
  const { DB, schedule } = harness();
  DB.clients.push({ id: 'c1', name: 'Player', sessionRequests: [{ id: 'old', status: 'open', message: 'Hi' }] });
  schedule('c1', 'old', 1);
  assert.deepEqual([DB.scheduled.length, DB.clients[0].sessionRequests[0].status], [1, 'scheduled']);
});

test('converting a paid lead keeps every session, counting times already booked on Cal.com', async () => {
  const { DB, Business, Waitlist } = harness();
  DB.leads.push({
    id: 'lead1', name: 'Player', discord: 'player', packageName: 'Duo', service: 'Coaching duo', assignedCoachId: 'a', sessionCount: 2,
    payment: { status: 'paid', sessions: 5, amount: 12500, currency: 'usd' },
  }, { id: 'lead2', name: 'Quote', discord: 'quote', sessionCount: 3 }, { id: 'lead3', name: 'Single', discord: 'single' });
  DB.scheduled.push({ id: 'cal-1', leadId: 'lead1', clientId: '', date: '2099-01-01' },
    { id: 'cal-2', leadId: 'lead1', clientId: '', date: '2099-01-02', done: true, cancelled: true });
  for (const id of ['lead1', 'lead2', 'lead3']) await Waitlist.convert(id);
  const [paid, quote, single] = DB.clients;
  assert.deepEqual([paid.packages[0].total, paid.packages[0].price, paid.packages[0].paid], [5, 125, true]);
  assert.deepEqual([paid.coachId, ...paid.coachIds], ['a', 'a']);
  assert.equal(DB.scheduled[0].clientId, paid.id);
  assert.equal(Business.requestRemaining(paid.sessionRequests[0]), 4);
  assert.deepEqual([quote.packages, quote.sessionRequests[0].sessionCount], [undefined, 3]);
  assert.equal(single.sessionRequests, undefined);
});

test('a paid lead for a linked website package gets its template, and nothing else does', async () => {
  const { DB, Business, Waitlist } = harness();
  DB.packageTemplates.push({ id: 't1', name: 'Bootcamp', total: 8, price: 200, websitePackageId: 'guide:camp' });
  const lead = { discord: 'x', packageId: 'guide:camp', packageName: 'Overwatch Bootcamp · psev / Ash', packagePrice: '$200 USD', assignedCoachId: 'a', sessionCount: 1 };
  const payment = { status: 'paid', sessions: 1, amount: 18000, currency: 'usd' };
  DB.leads.push({ ...lead, id: 'paid', payment }, { ...lead, id: 'unpaid' }, { ...lead, id: 'other', packageId: 'guide:else', payment },
    { ...lead, id: 'counted', packagePrice: '$25 USD/Session', payment: { ...payment, sessions: 3 } });
  assert.match(Waitlist.card(Waitlist.find('paid')), /Gets Bootcamp: 8 sessions/);
  assert.doesNotMatch(Waitlist.card(Waitlist.find('other')), /Gets /);
  for (const id of ['paid', 'unpaid', 'other', 'counted']) await Waitlist.convert(id);
  const [paid, unpaid, other, counted] = DB.clients;
  const { name, total, used, price, paid: isPaid, templateId } = paid.packages[0];
  assert.deepEqual([name, total, used, price, isPaid, templateId], ['Bootcamp', 8, 0, 180, true, 't1'], 'the price is what Stripe charged');
  assert.equal(Business.requestRemaining(paid.sessionRequests[0]), 8);
  assert.equal(unpaid.packages, undefined);
  assert.deepEqual([other.packages[0].name, other.packages[0].total], [lead.packageName, 1]);
  assert.deepEqual([counted.packages[0].total, counted.packages[0].templateId], [3, undefined]);
});

test('a template links to one website package, and keeps its link when the list is down', async () => {
  const { DB, Business, field, toasts } = harness();
  const save = (values, id = '') => {
    for (const [key, value] of Object.entries({ name: 'Bootcamp', total: '8', price: '200', description: '', website: '', ...values })) field(`pt-${key}`).value = value;
    Business.templateSave(id);
  };
  Business.websitePackages = async () => [{ id: 'guide:camp', name: 'Overwatch <Bootcamp>', price: '$200 USD' }];
  await Business.templateEdit();
  assert.match(field('modal').innerHTML, /<option value="guide:camp" >Overwatch &lt;Bootcamp&gt; · \$200 USD<\/option>/);
  save({ website: 'guide:camp' });
  const [template] = DB.packageTemplates;
  assert.equal(template.websitePackageId, 'guide:camp');
  save({ name: 'Copy', website: 'guide:camp' });
  assert.equal(DB.packageTemplates.length, 1);
  assert.match(toasts.at(-1), /"Bootcamp" is already linked/);
  Business.websitePackages = async () => { throw new Error('offline'); };
  await Business.templateEdit(template.id);
  assert.match(field('modal').innerHTML, /<option value="guide:camp" selected>/);
  save({ website: 'guide:camp', total: '16' }, template.id);
  assert.deepEqual([template.total, template.websitePackageId], [16, 'guide:camp']);
});
