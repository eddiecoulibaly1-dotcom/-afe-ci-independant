'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');

test('legacy localStorage payload migrates additively without inventing hatch dates', () => {
  const match = html.match(/function migrateData\(input\)\{[\s\S]*?\}function load\(\)/);
  assert.ok(match, 'versioned migration helper must exist');
  const source = match[0].replace(/function load\(\)$/, '');
  const context = { structuredClone, base: { schemaVersion: 2, products: [], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] } };
  vm.createContext(context);
  vm.runInContext(source + ';this.migrateData=migrateData;', context);
  const legacy = { products: [{ id: 'p1' }], lots: [{ id: 'l1', date: '2025-01-02', current: 4 }], feeds: [{ id: 'f1', qty: 12 }], eggs: [{ id: 'e1', qty: 8 }] };
  const migrated = context.migrateData(legacy);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.lots[0].hatchDate, '');
  assert.equal(migrated.lots[0].birthDate, '');
  assert.equal(migrated.lots[0].date, '2025-01-02');
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.feeds[0].feedType, 'Non précisé');
  assert.equal(migrated.eggs[0].qty, 8);
  assert.equal(migrated.products[0].id, 'p1');
});

test('already-versioned data preserves a real hatch date and unknown fields', () => {
  const match = html.match(/function migrateData\(input\)\{[\s\S]*?\}function load\(\)/);
  const context = { structuredClone, base: { schemaVersion: 2, products: [], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] } };
  vm.createContext(context);
  vm.runInContext(match[0].replace(/function load\(\)$/, '') + ';this.migrateData=migrateData;', context);
  const migrated = context.migrateData({ schemaVersion: 1, products: [], lots: [{ id: 'l2', hatchDate: '2026-12-01', customField: 'keep' }] });
  assert.equal(migrated.lots[0].hatchDate, '2026-12-01');
  assert.equal(migrated.lots[0].birthDate, '2026-12-01');
  assert.equal(migrated.lots[0].customField, 'keep');
});

test('local-only build does not require a remote Supabase CDN script at startup', () => {
  assert.doesNotMatch(html, /cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/);
  assert.doesNotMatch(html, /window\.supabase\.createClient/);
});

test('unsafe imported IDs are replaced before they reach inline handlers', () => {
  const match = html.match(/function migrateData\(input\)\{[\s\S]*?\}function load\(\)/);
  const context = { structuredClone, base: { schemaVersion: 2, products: [], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] }, id: () => 'safe-generated-id' };
  vm.createContext(context);
  vm.runInContext(match[0].replace(/function load\(\)$/, '') + ';this.migrateData=migrateData;', context);
  const payload = `x');alert(1);//`;
  const migrated = context.migrateData({
    products: [{ id: payload, name: 'Produit conservé' }],
    orders: [{ id: payload, customer: 'Client conservé' }],
    lots: [{ id: payload, name: 'Lot conservé', hatchDate: '2026-12-01' }],
    feeds: [{ id: payload, name: 'Aliment conservé' }],
    health: [{ id: payload, note: 'Observation conservée' }],
    finance: [{ id: payload, amount: 100 }],
    consumptions: [{ id: payload, qty: 2 }],
    eggs: [{ id: payload, qty: 3 }]
  });
  for (const key of ['products','orders','lots','feeds','health','finance','consumptions','eggs']) {
    assert.match(migrated[key][0].id, /^[A-Za-z0-9_-]{1,80}$/);
    assert.notEqual(migrated[key][0].id, payload);
  }
  assert.equal(migrated.lots[0].name, 'Lot conservé');
  assert.equal(migrated.lots[0].birthDate, '2026-12-01');
});
