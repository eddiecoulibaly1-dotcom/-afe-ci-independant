const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('function parseLocalDate');
const end = html.indexOf('function go(', start);
assert.ok(start >= 0 && end > start, 'lot age helpers must exist in index.html');
const api = vm.runInNewContext(html.slice(start, end) + ';({parseLocalDate, lotAge})');
test('rejects impossible and malformed local dates', () => { assert.equal(api.parseLocalDate('2026-02-30'), null); assert.equal(api.parseLocalDate('not-a-date'), null); assert.equal(api.parseLocalDate('2026-02-28').d, 28); });
test('calculates exact days and weeks plus remainder', () => { const r=api.lotAge({hatchDate:'2026-11-27'},new Date(2026,11,4,12)); assert.equal(r.days,7); assert.equal(r.label,'7 j · 1 sem. + 0 j'); });
test('does not infer hatch date from arrival or legacy age', () => { assert.equal(api.lotAge({date:'2026-11-01',age:30},new Date(2026,11,4)).label,'Non renseigné'); });
test('flags future hatch dates', () => { assert.equal(api.lotAge({hatchDate:'2026-12-05'},new Date(2026,11,4)).label,'Date future à corriger'); });
test('handles leap day and year boundary', () => { assert.equal(api.lotAge({hatchDate:'2024-02-29'},new Date(2024,2,1)).days,1); assert.equal(api.lotAge({hatchDate:'2025-12-31'},new Date(2026,0,1)).days,1); });

test('refreshes lot age display when the page becomes visible again', () => { assert.match(html, /addEventListener\('visibilitychange',[\s\S]*?ageDay=today\(\);render\(\)/); });

test('keeps the Preview prototype offline from the production Supabase catalog', () => { assert.doesNotMatch(html, /cyelvzywwqymxnziupxk\.supabase\.co|createClient\(|supa\.from\(/); assert.match(html, /catalogue distant est désactivé sur cette version de test/); });


function runMigration(stored) {
  const loadStart = html.indexOf('function load(){');
  const loadEnd = html.indexOf('function save(){', loadStart);
  assert.ok(loadStart >= 0 && loadEnd > loadStart, 'storage loader must exist');
  const source = html.slice(loadStart, loadEnd) + ';load()';
  const writes = [];
  const context = {
    KEY: 'afe-ci-ferme',
    base: { products: [], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] },
    localStorage: {
      getItem: () => JSON.stringify(stored),
      setItem: (_key, value) => writes.push(JSON.parse(value))
    },
    structuredClone
  };
  return { value: vm.runInNewContext(source, context), writes };
}

test('migrates legacy storage additively without inventing hatch dates', () => {
  const legacy = {
    products: [{ id: 'p1', name: 'Pintade' }],
    lots: [{ id: 'l1', date: '2026-11-01', age: 30, count: 12, customNote: 'historique' }],
    orders: [{ id: 'o1', status: 'open' }],
    feeds: [{ id: 'f1', quantity: 25 }],
    schemaVersion: 1
  };
  const { value, writes } = runMigration(legacy);
  assert.equal(value.schemaVersion, 2);
  assert.equal(value.lots[0].hatchDate, '');
  assert.equal(value.lots[0].date, '2026-11-01');
  assert.equal(value.lots[0].age, 30);
  assert.equal(value.lots[0].customNote, 'historique');
  assert.deepEqual(JSON.parse(JSON.stringify(value.products)), legacy.products);
  assert.deepEqual(JSON.parse(JSON.stringify(value.orders)), legacy.orders);
  assert.equal(value.feeds[0].feedType, 'Non précisé');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].schemaVersion, 2);
});

test('keeps an existing hatch date and does not rewrite current schema storage', () => {
  const current = {
    products: [],
    lots: [{ id: 'l2', hatchDate: '2026-11-27', date: '2026-11-28', count: 8 }],
    schemaVersion: 2
  };
  const { value, writes } = runMigration(current);
  assert.equal(value.lots[0].hatchDate, '2026-11-27');
  assert.equal(value.lots[0].date, '2026-11-28');
  assert.equal(value.schemaVersion, 2);
  assert.equal(writes.length, 0);
});

test('normalizes missing hatch dates in schema v2 without deriving them from arrival', () => {
  const current = {
    products: [],
    lots: [{ id: 'l3', date: '2026-10-01', age: 45 }],
    schemaVersion: 2
  };
  const { value } = runMigration(current);
  assert.equal(value.lots[0].hatchDate, '');
  assert.equal(value.lots[0].date, '2026-10-01');
  assert.equal(value.lots[0].age, 45);
});
