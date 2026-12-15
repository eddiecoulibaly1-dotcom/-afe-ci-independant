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
  assert.equal(migrated.schemaVersion, 1);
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
