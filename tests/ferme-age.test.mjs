import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const helperStart = html.indexOf('function parseLocalDate(');
const helperEnd = html.indexOf('function go(', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'date and mortality helpers must exist');
const helperContext = {};
vm.runInNewContext(html.slice(helperStart, helperEnd), helperContext);
const { parseLocalDate, lotAge, applyMortality, applyFeedConsumption } = helperContext;

const normalizerStart = html.indexOf('function normalizeFarmData(');
const normalizerEnd = html.indexOf('function load()', normalizerStart);
assert.ok(normalizerStart >= 0 && normalizerEnd > normalizerStart, 'shared migration normalizer must exist');
const base = { products: [{ id: 'base-product' }], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] };
let generatedId = 0;
const migrationContext = { structuredClone: value => structuredClone(value), id: () => `test-generated-${++generatedId}` };
vm.runInNewContext('const base = ' + JSON.stringify(base) + ';' + html.slice(normalizerStart, normalizerEnd) + ';this.normalizeFarmData = normalizeFarmData;', migrationContext);
const normalizeFarmData = migrationContext.normalizeFarmData;

test('strict local calendar dates reject impossible and malformed dates', () => {
  assert.equal(parseLocalDate('2026-02-29'), null);
  assert.equal(parseLocalDate('2026-13-01'), null);
  assert.equal(parseLocalDate('2026-2-01'), null);
  assert.deepEqual({ ...parseLocalDate('2024-02-29') }, { y: 2024, m: 2, d: 29 });
});

test('age is calculated only from real hatchDate in days and weeks plus remainder', () => {
  const age = lotAge({ hatchDate: '2026-11-28', date: '2026-12-01', age: 90 }, new Date(2026, 11, 5, 12));
  assert.equal(age.days, 7);
  assert.equal(age.weeks, 1);
  assert.equal(age.remainder, 0);
  assert.ok(age.label.includes('7 j · 1 sem. + 0 j'));
});

test('missing, invalid and future hatch dates do not fall back to arrival or historical age', () => {
  assert.equal(lotAge({ hatchDate: '', date: '2026-01-01', age: 30 }, new Date(2026, 11, 5)).days, null);
  assert.ok(lotAge({ hatchDate: '2026-12-06', date: '2026-01-01' }, new Date(2026, 11, 5)).label.includes('future'));
  assert.ok(lotAge({ hatchDate: 'bad' }, new Date(2026, 11, 5)).label.includes('invalide'));
});

test('calendar-day age remains stable across leap days and DST transitions', () => {
  assert.equal(lotAge({ hatchDate: '2024-02-29' }, new Date(2024, 2, 1)).days, 1);
  assert.equal(lotAge({ hatchDate: '2026-03-28' }, new Date(2026, 2, 30, 12)).days, 2);
});

test('schema v3 migration is additive, preserves unknown fields and never invents hatch dates', () => {
  const migrated = normalizeFarmData({
    schemaVersion: 1,
    products: [{ id: 'p1' }],
    orders: [],
    lots: [{ id: 'l1', date: '2026-01-01', age: 30, custom: 'keep' }, { id: 'l2', hatchDate: '2026-02-01' }],
    customField: 'preserved'
  });
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(migrated.customField, 'preserved');
  assert.equal(migrated.lots[0].date, '2026-01-01');
  assert.equal(migrated.lots[0].age, 30);
  assert.equal(migrated.lots[0].hatchDate, '');
  assert.equal(migrated.lots[0].custom, 'keep');
  assert.equal(migrated.lots[1].hatchDate, '2026-02-01');
  assert.deepEqual(Array.from(migrated.products, p => p.id), ['p1']);
});

test('schema normalizer repairs malformed collections without discarding valid data', () => {
  const migrated = normalizeFarmData({ products: {}, orders: null, lots: 'invalid', feeds: [{ name: 'Starter' }] });
  assert.ok(Array.isArray(migrated.products));
  assert.ok(Array.isArray(migrated.orders));
  assert.ok(Array.isArray(migrated.lots));
  assert.equal(migrated.feeds[0].feedType, 'Non précisé');
});

test('local storage load and JSON import both use the same versioned normalizer', () => {
  assert.ok(html.includes('const raw=JSON.parse(localStorage.getItem(KEY));'));
  assert.ok(html.includes('const y=normalizeFarmData(raw);'));
  assert.ok(html.includes('db=normalizeFarmData(x);save();alert(\'Sauvegarde importée.\')'));
  assert.ok(html.includes('function save(){db.schemaVersion=3;'));
});

test('lot age refreshes on local date change and when the app regains visibility or focus', () => {
  assert.ok(html.includes('refreshAgeAtMidnight()'));
  assert.ok(html.includes("addEventListener('visibilitychange'"));
  assert.ok(html.includes("addEventListener('focus'"));
});

test('mortality rejects over-counts without mutating the lot', () => {
  const lot = { current: 5 };
  assert.equal(applyMortality(lot, 6), false);
  assert.equal(lot.current, 5);
});

test('mortality accepts a valid integer and subtracts exactly once', () => {
  const lot = { current: 5 };
  assert.equal(applyMortality(lot, '2'), true);
  assert.equal(lot.current, 3);
});

test('mortality rejects zero, negative, fractional, unsafe and non-numeric counts without mutation', () => {
  for (const count of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, 'abc', '']) {
    const lot = { current: 5 };
    assert.equal(applyMortality(lot, count), false);
    assert.equal(lot.current, 5);
  }
});

test('mortality rejects invalid lot balances without mutation', () => {
  for (const current of [-1, 1.5, NaN, Infinity]) {
    const lot = { current };
    assert.equal(applyMortality(lot, 1), false);
    assert.equal(lot.current, current);
  }
});

test('real health form requires a selected lot and validates before recording mortality', () => {
  const start = html.indexOf('function addHealth()');
  const end = html.indexOf('function addFinance()', start);
  const handler = html.slice(start, end);
  const guard = handler.indexOf("v.type==='Mortalité'&&(!l||!applyMortality(l,v.count))");
  const record = handler.indexOf('db.health.unshift');
  assert.ok(guard >= 0, 'mortality handler must reject missing lot and invalid count');
  assert.ok(record > guard, 'health event must be recorded only after mortality validation');
  assert.ok(handler.includes('min="1" step="1" required'));
  assert.ok(handler.includes('return false}db.health.unshift'));
});

test('feed consumption subtracts a valid quantity once and rounds remaining stock to kg cents', () => {
  const feed = { qty: 3.25 };
  assert.equal(applyFeedConsumption(feed, '1.2'), true);
  assert.equal(feed.qty, 2.05);
});

test('feed consumption rejects NaN, infinity, zero, negative and over-stock without mutation', () => {
  for (const quantity of ['abc', NaN, Infinity, 0, -0.1, 2.01]) {
    const feed = { qty: 2 };
    assert.equal(applyFeedConsumption(feed, quantity), false);
    assert.equal(feed.qty, 2);
  }
});

test('feed consumption rejects corrupt stock balances without mutation', () => {
  for (const qty of [-1, NaN, Infinity]) {
    const feed = { qty };
    assert.equal(applyFeedConsumption(feed, 1), false);
    assert.ok(Object.is(feed.qty, qty));
  }
});

test('consumption form validates stock before writing the consumption journal', () => {
  const start = html.indexOf("document.getElementById('consume').onsubmit");
  const end = html.indexOf("document.getElementById('eggForm').onsubmit", start);
  const handler = html.slice(start, end);
  assert.ok(handler.indexOf('applyFeedConsumption(f,q)') >= 0);
  assert.ok(handler.indexOf('applyFeedConsumption(f,q)') < handler.indexOf('db.consumptions.unshift'));
});

test('egg collection accepts only safe non-negative integer quantities', () => {
  const helperStart = html.indexOf('function isValidEggQuantity(');
  const helperEnd = html.indexOf('function isValidLotInitial(', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = html.slice(helperStart, helperEnd);
  const context = {};
  vm.runInNewContext(helper + ';this.validate = isValidEggQuantity;', context);
  for (const value of [0, 1, '12']) assert.equal(context.validate(value), true);
  for (const value of ['', ' ', -1, '-1', 1.5, '1.5', 'abc', Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(context.validate(value), false);
  }
  const start = html.indexOf('function addEgg()');
  const end = html.indexOf('function renderEggs()', start);
  const handler = html.slice(start, end);
  assert.ok(handler.includes('isValidEggQuantity('));
  assert.ok(handler.indexOf('isValidEggQuantity(') < handler.indexOf('db.eggs.unshift'));
  assert.equal((html.match(/isValidEggQuantity\(/g) || []).length, 3,
    'the shared validator is declared once and called by both egg collection handlers');
});

test('shared egg quantity validator rejects decimals, unsafe integers and non-numeric input', () => {
  const start = html.indexOf('function isValidEggQuantity(');
  const end = html.indexOf('function isValidLotInitial(', start);
  const ctx = {};
  vm.runInNewContext(html.slice(start, end) + ';this.isValidEggQuantity=isValidEggQuantity;', ctx);
  for (const value of ['abc', '1.5', '-1', String(Number.MAX_SAFE_INTEGER + 1), '']) {
    assert.equal(ctx.isValidEggQuantity(value), false);
  }
  assert.equal(ctx.isValidEggQuantity('0'), true);
  assert.equal(ctx.isValidEggQuantity('12'), true);
});

test('lot creation requires a positive safe integer headcount and non-negative integer legacy age', () => {
  const start = html.indexOf('function isValidLotInitial(');
  const end = html.indexOf('function go(', start);
  const ctx = {};
  vm.runInNewContext(html.slice(start, end) + ';this.isValidLotInitial=isValidLotInitial;', ctx);
  for (const value of ['0', '-1', '1.5', 'abc', String(Number.MAX_SAFE_INTEGER + 1)]) {
    assert.equal(ctx.isValidLotInitial(value), false);
  }
  assert.equal(ctx.isValidLotInitial('1'), true);
  const handlerStart = html.indexOf('function addLot()');
  const handlerEnd = html.indexOf('function addFeed()', handlerStart);
  const handler = html.slice(handlerStart, handlerEnd);
  assert.ok(handler.includes('isValidLotInitial(v.initial)'));
  assert.ok(handler.includes('Number.isSafeInteger(Number(v.age))'));
});

test('both egg collection paths validate quantity before writing records', () => {
  const modalStart = html.indexOf('function addEgg()');
  const modalEnd = html.indexOf('function renderEggs()', modalStart);
  const modal = html.slice(modalStart, modalEnd);
  const formStart = html.indexOf("document.getElementById('eggForm').onsubmit");
  const formEnd = html.indexOf('function exportData()', formStart);
  const form = html.slice(formStart, formEnd);
  assert.ok(modal.includes('isValidEggQuantity(eggQty)'));
  assert.ok(form.includes('isValidEggQuantity(qty)'));
  assert.ok(form.indexOf('isValidEggQuantity(qty)') < form.indexOf('db.eggs.unshift'));
});

test('HTML escaping covers imported numeric and date values rendered in cards and alerts', () => {
  const escStart = html.indexOf('function esc(');
  const escEnd = html.indexOf('function cash(', escStart);
  assert.ok(escStart >= 0 && escEnd > escStart, 'shared HTML escape helper must exist');
  const context = {};
  vm.runInNewContext(html.slice(escStart, escEnd) + ';this.escapeHtml=esc;', context);
  assert.equal(context.escapeHtml('<img src=x onerror=alert(1)>'),
    '&lt;img src=x onerror=alert(1)&gt;');
  for (const safeFragment of [
    'Stock renseigné : ${esc(p.stock)}',
    '${esc(o.qty)} unité(s) · ${esc(o.date)}',
    '${esc(l.current)}/${esc(l.initial)}',
    '${esc(f.qty)} kg</span>',
    'Seuil d’alerte : ${esc(f.threshold)} kg',
    '${esc(c.date)} · ${esc(c.feed)} : ${esc(c.qty)} kg',
    '${esc(h.count)} animal(aux)',
    '${esc(h.lot)} · ${esc(h.date)}',
    '(${esc(f.qty)} kg).'
  ]) assert.ok(html.includes(safeFragment), 'expected escaped rendering: ' + safeFragment);
});
