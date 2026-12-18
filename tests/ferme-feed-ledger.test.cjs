const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const helperStart = html.indexOf('function feedMovementBalanceGrams(');
const migrationStart = html.indexOf('function migrateData(raw){');
const migrationEnd = html.indexOf('function load(){', migrationStart);
assert.ok(helperStart >= 0 && migrationStart > helperStart && migrationEnd > migrationStart,
  'ledger helpers and migration must be present before load');
const helperSource = html.slice(helperStart, migrationStart);
const migrationSource = html.slice(migrationStart, migrationEnd);
const balance = vm.runInNewContext(helperSource + ';feedMovementBalanceGrams');
const migrate = vm.runInNewContext(
  'const base={products:[],orders:[],lots:[],feeds:[],health:[],finance:[],consumptions:[],eggs:[]};' +
  'const today=()=>\'2026-12-18\';' + helperSource + migrationSource + ';migrateData',
  { structuredClone }
);
const stockReadersSource = html.slice(html.indexOf('function feedStockGrams('), html.indexOf('function migrateData(raw){'));

test('ledger computes signed integer grams per feed only', () => {
  const rows = [
    {feedId:'f1',direction:'in',quantityGrams:12000},
    {feedId:'f1',direction:'out',quantityGrams:2500},
    {feedId:'f2',direction:'in',quantityGrams:7000}
  ];
  assert.equal(balance('f1', rows), 9500);
  assert.equal(balance('f2', rows), 7000);
  assert.equal(balance('missing', rows), 0);
});

test('malformed movement invalidates the feed balance instead of hiding corruption', () => {
  assert.ok(Number.isNaN(balance('f1', [{feedId:'f1',direction:'out',quantityGrams:0}])));
  assert.ok(Number.isNaN(balance('f1', [{feedId:'f1',direction:'sideways',quantityGrams:500}])));
  assert.ok(Number.isNaN(balance('f1', [{feedId:'f1',direction:'in',quantityGrams:1.5}])));
});

test('v6 migration reconciles a legacy snapshot when movements already exist without opening stock', () => {
  const legacy = {
    schemaVersion:5,
    feeds:[{id:'f1',qty:7.5}],
    feedMovements:[{id:'m1',feedId:'f1',kind:'consumption',direction:'out',quantityGrams:1000,occurredOn:'2026-12-17'}]
  };
  const migrated = migrate(legacy);
  assert.equal(migrated.schemaVersion, 6);
  assert.equal(migrated.feeds[0].qty, 7.5);
  assert.equal(balance('f1', migrated.feedMovements), 7500);
  const correction = migrated.feedMovements.find(m=>m.id==='migration-v6-reconcile-f1');
  assert.equal(correction.kind, 'reconciliation');
  assert.equal(correction.direction, 'in');
  assert.equal(correction.quantityGrams, 8500);
});

test('v6 migration creates one opening movement for positive legacy stock without a ledger', () => {
  const migrated = migrate({schemaVersion:5,feeds:[{id:'f2',qty:12.345}],feedMovements:[]});
  assert.equal(balance('f2', migrated.feedMovements), 12345);
  assert.equal(migrated.feedMovements.filter(m=>m.feedId==='f2').length, 1);
  assert.equal(migrated.feeds[0].qty, 12.345);
});

test('repeated migration does not duplicate reconciliation or opening movements', () => {
  const legacy = {schemaVersion:5,feeds:[{id:'f3',qty:4.2}],feedMovements:[
    {id:'consume-1',feedId:'f3',kind:'consumption',direction:'out',quantityGrams:800,occurredOn:'2026-12-17'}
  ]};
  const once = migrate(legacy);
  const twice = migrate(once);
  assert.equal(twice.feedMovements.length, once.feedMovements.length);
  assert.equal(JSON.stringify(twice.feedMovements), JSON.stringify(once.feedMovements));
  assert.equal(balance('f3', twice.feedMovements), 4200);
});

test('schema v6 projection is overwritten from the ledger, never trusted as stock authority', () => {
  const first = migrate({schemaVersion:5,feeds:[{id:'f4',qty:6}],feedMovements:[]});
  first.feeds[0].qty = 999;
  const reloaded = migrate(first);
  assert.equal(reloaded.feeds[0].qty, 6);
  assert.equal(balance('f4', reloaded.feedMovements), 6000);
});

test('zero legacy stock remains zero without inventing a positive opening movement', () => {
  const migrated = migrate({schemaVersion:5,feeds:[{id:'f5',qty:0}],feedMovements:[]});
  assert.equal(balance('f5', migrated.feedMovements), 0);
  assert.equal(migrated.feedMovements.length, 0);
});

test('stock displays, dashboard, alerts and consumption validation read the ledger', () => {
  assert.match(html, /const stock=feedStockKg\(f\)/);
  assert.match(html, /feedStocks=db\.feeds\.map\(feedStockKg\)/);
  assert.match(html, /Number\.isFinite\(stock\)&&stock<=f\.threshold/);
  assert.match(html, /q>feedStockKg\(f\)/);
  assert.match(html, /Number\.isFinite\(feedStockKg\(f\)\)\?feedStockKg\(f\)\.toFixed/);
});
