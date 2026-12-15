const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');

test('import migration replaces hostile IDs before inline handlers render', () => {
  assert.ok(html.includes("const safeId=typeof record.id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(record.id)?record.id:id()"));
  for (const collection of ['products','orders','lots','feeds','health','finance','consumptions','eggs']) {
    assert.ok(html.includes("'" + collection + "'"));
  }
});

test('all imported collections pass through the same ID normalizer', () => {
  assert.ok(html.includes("for(const key of ['products','orders','lots','feeds','health','finance','consumptions','eggs'])"));
  assert.ok(html.includes("migrated[key]=migrated[key].map(item=>"));
  assert.ok(html.includes("return {...record,id:safeId}"));
});

test('ID allowlist excludes quote and markup characters used by inline handlers', () => {
  const allowed = /^[A-Za-z0-9_-]{1,80}$/;
  for (const hostile of [
    "x');alert(1);//",
    'x" onmouseover="alert(1)',
    '<img src=x onerror=alert(1)>'
  ]) assert.equal(allowed.test(hostile), false);
  assert.equal(allowed.test('lot_2026-01'), true);
});

test('actual import migration sanitizes hostile IDs in every persisted collection', () => {
  const start = html.indexOf('function migrateData(input){');
  const end = html.indexOf('function load(){', start);
  assert.ok(start >= 0 && end > start, 'migration function must be present and bounded');
  const base = {
    schemaVersion: 2,
    products: [], orders: [], lots: [], feeds: [], health: [],
    finance: [], consumptions: [], eggs: []
  };
  const migrateData = vm.runInNewContext(
    html.slice(start, end) + '; migrateData',
    { base, id: () => 'generated-safe-id', structuredClone: value => JSON.parse(JSON.stringify(value)) }
  );
  const collections = Object.keys(base).filter(key => key !== 'schemaVersion');
  const hostile = "lot');alert(1);//";
  const input = Object.fromEntries(collections.map(key => [
    key,
    [{ id: hostile, retainedCustomField: 'preserved' }]
  ]));
  const migrated = migrateData(input);
  for (const key of collections) {
    assert.equal(migrated[key][0].id, 'generated-safe-id', key);
    assert.equal(migrated[key][0].retainedCustomField, 'preserved', key);
  }
});

test('migration never guesses a hatch date from an arrival or purchase date', () => {
  const start = html.indexOf('function migrateData(input){');
  const end = html.indexOf('function load(){', start);
  const base = {
    schemaVersion: 2,
    products: [], orders: [], lots: [], feeds: [], health: [],
    finance: [], consumptions: [], eggs: []
  };
  const migrateData = vm.runInNewContext(
    html.slice(start, end) + '; migrateData',
    { base, id: () => 'safe-lot-id', structuredClone: value => JSON.parse(JSON.stringify(value)) }
  );
  const migrated = migrateData({ lots: [{ id: 'lot-1', arrivalDate: '2026-12-01' }] });
  assert.equal(migrated.lots[0].birthDate, '');
  assert.equal(migrated.lots[0].hatchDate, '');
  assert.equal(migrated.lots[0].arrivalDate, '2026-12-01');
});

test('migration safely preserves malformed legacy rows without crashing collection normalization', () => {
  const start = html.indexOf('function migrateData(input){');
  const end = html.indexOf('function load(){', start);
  assert.ok(start >= 0 && end > start, 'migration function must be present and bounded');
  const base = {
    schemaVersion: 2,
    products: [], orders: [], lots: [], feeds: [], health: [],
    finance: [], consumptions: [], eggs: []
  };
  let sequence = 0;
  const migrateData = vm.runInNewContext(
    html.slice(start, end) + '; migrateData',
    {
      base,
      id: () => 'legacy-row-' + (++sequence),
      structuredClone: value => JSON.parse(JSON.stringify(value))
    }
  );
  const migrated = migrateData({
    products: [null, 'legacy-product', ['unexpected-array']],
    lots: [null, 'legacy-lot', ['unexpected-lot-array']]
  });
  for (const key of ['products', 'lots']) {
    assert.equal(migrated[key].length, 3, key);
    for (const row of migrated[key]) {
      assert.equal(typeof row, 'object', key);
      assert.match(row.id, /^[A-Za-z0-9_-]{1,80}$/, key);
    }
  }
  assert.equal(migrated.products[0].legacyValue, null);
  assert.equal(migrated.products[1].legacyValue, 'legacy-product');
  assert.deepEqual(Array.from(migrated.lots[2].legacyValue), ['unexpected-lot-array']);
});
