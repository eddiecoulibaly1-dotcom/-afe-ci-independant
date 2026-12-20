const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('function migrateData(');
const end = html.indexOf('function go(', start);
assert.ok(start >= 0 && end > start, 'age helpers must remain in index.html');
const sandbox = { Date, Math, structuredClone, base: { products: [], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] } };
vm.runInNewContext(html.slice(start, end) + '\nglobalThis.age = lotAge; globalThis.parse = parseLocalDate; globalThis.migrate = migrateData;', sandbox);

test('calculates age in days and weeks plus remaining days', () => {
  const result = sandbox.age('2026-12-13', new Date(2026, 11, 20, 12));
  assert.equal(result.valid, true);
  assert.equal(result.days, 7);
  assert.equal(result.weeks, 1);
  assert.equal(result.remainder, 0);
});

test('same-day hatch is zero days', () => {
  assert.equal(sandbox.age('2026-12-20', new Date(2026, 11, 20)).days, 0);
});

test('rejects impossible and malformed local dates', () => {
  assert.equal(sandbox.parse('2026-02-30'), null);
  assert.equal(sandbox.parse('20/12/2026'), null);
  assert.equal(sandbox.age('not-a-date').reason, 'invalid');
});

test('does not invent an age for missing or future hatch dates', () => {
  assert.equal(sandbox.age('').reason, 'missing');
  assert.equal(sandbox.age('2026-12-21', new Date(2026, 11, 20)).reason, 'future');
});

test('calendar-day arithmetic is stable across a daylight-saving boundary', () => {
  const result = sandbox.age('2026-03-07', new Date(2026, 2, 9, 12));
  assert.equal(result.days, 2);
});

test('adds hatchDate and schema version without losing legacy lot fields', () => { const migrated = sandbox.migrate({ products: [], lots: [{ id: 'old-1', name: 'Lot ancien', date: '2026-12-01', initial: 20, current: 18, age: 4 }] }); assert.equal(migrated.schemaVersion, 2); assert.equal(migrated.lots[0].hatchDate, ''); assert.equal(migrated.lots[0].age, 4); assert.equal(migrated.lots[0].current, 18); });
