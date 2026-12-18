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

function movementApi() {
  const ledgerStart=html.indexOf('function feedMovementBalanceGrams(');
  const ledgerEnd=html.indexOf('function feedStockGrams(',ledgerStart);
  const movementStart=html.indexOf('function recordFeedMovement(');
  const movementEnd=html.indexOf('function addFeed(){',movementStart);
  assert.ok(ledgerStart>=0&&ledgerEnd>ledgerStart&&movementStart>ledgerEnd&&movementEnd>movementStart);
  const source='const db={feedMovements:[]};let sequence=0;function id(){return "movement-"+(++sequence)};' +
    html.slice(ledgerStart,ledgerEnd) + html.slice(movementStart,movementEnd) + ';({recordFeedMovement,db})';
  return vm.runInNewContext(source);
}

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
  assert.match(html, /recordFeedMovement\(f,'consumption',-q/);
  assert.match(html, /if\(!Number\.isSafeInteger\(next\)\|\|next<0\)return false/);
  assert.match(html, /Number\.isFinite\(feedStockKg\(f\)\)\?feedStockKg\(f\)\.toFixed/);
});

test('replayed receipt with the same operation key creates only one inbound movement', () => {
  const api=movementApi(),feed={id:'receipt-feed',qty:0};
  const first=api.recordFeedMovement(feed,'receipt',5,'2026-12-18','receipt-form','BL-42','receipt-op-42');
  const retry=api.recordFeedMovement(feed,'receipt',5,'2026-12-18','receipt-form','BL-42','receipt-op-42');
  assert.equal(first.created,true);
  assert.equal(retry.created,false);
  assert.equal(retry.movement.id,first.movement.id);
  assert.equal(api.db.feedMovements.length,1);
  assert.equal(feed.qty,5);
  assert.equal(balance('receipt-feed',api.db.feedMovements),5000);
});

test('replayed consumption with the same operation key decrements stock only once', () => {
  const api=movementApi(),feed={id:'consume-feed',qty:0};
  api.recordFeedMovement(feed,'opening',5,'2026-12-18','feed-creation','', 'opening-consume-feed');
  const first=api.recordFeedMovement(feed,'consumption',-2,'2026-12-18','consumption-form','', 'consume-op-1','lot-7');
  const retry=api.recordFeedMovement(feed,'consumption',-2,'2026-12-18','consumption-form','', 'consume-op-1','lot-7');
  assert.equal(first.created,true);
  assert.equal(retry.created,false);
  assert.equal(retry.movement.id,first.movement.id);
  assert.equal(api.db.feedMovements.length,2);
  assert.equal(balance('consume-feed',api.db.feedMovements),3000);
  assert.equal(feed.qty,3);
  assert.equal(first.movement.lotId,'lot-7');
});

test('an idempotency key cannot be reused with a different movement payload', () => {
  const api=movementApi(),feed={id:'key-feed',qty:0};
  const first=api.recordFeedMovement(feed,'receipt',1,'2026-12-18','receipt-form','REF-1','same-key');
  const conflict=api.recordFeedMovement(feed,'receipt',2,'2026-12-18','receipt-form','REF-1','same-key');
  assert.equal(first.created,true);
  assert.equal(conflict,false);
  assert.equal(api.db.feedMovements.length,1);
  assert.equal(feed.qty,1);
});

test('receipt and consumption forms persist separate idempotency keys and rotate them after submission', () => {
  assert.match(html, /id="cOperationId"/);
  assert.match(html, /id="rOperationId"/);
  assert.match(html, /localStorage\.getItem\(key\)/);
  assert.match(html, /localStorage\.setItem\(key,value\)/);
  assert.match(html, /feedOperationId\('consumption'\)/);
  assert.match(html, /feedOperationId\('receipt'\)/);
  assert.match(html, /recordFeedMovement\(f,'consumption',-q,date,'consumption-form','',operationId,lot\)/);
  assert.match(html, /rotateFeedOperationId\('consumption','cOperationId'\)/);
  assert.match(html, /rotateFeedOperationId\('receipt','rOperationId'\)/);
});

test('same consumption operation key with a different lot is rejected as a payload conflict', () => {
  const api=movementApi(),feed={id:'lot-conflict-feed',qty:0};
  api.recordFeedMovement(feed,'opening',4,'2026-12-18','feed-creation','', 'opening-lot-conflict');
  const first=api.recordFeedMovement(feed,'consumption',-1,'2026-12-18','consumption-form','', 'same-consume-key','lot-A');
  const conflict=api.recordFeedMovement(feed,'consumption',-1,'2026-12-18','consumption-form','', 'same-consume-key','lot-B');
  assert.equal(first.created,true);
  assert.equal(conflict,false);
  assert.equal(api.db.feedMovements.length,2);
  assert.equal(balance('lot-conflict-feed',api.db.feedMovements),3000);
});

test('schema versions 2 through 6 migrate repeatedly without duplicate ledger entries', () => {
  for (const version of [2,3,4,5,6]) {
    const feedId='matrix-v'+version;
    const legacy={schemaVersion:version,feeds:[{id:feedId,qty:10}],feedMovements:[]};
    let expectedGrams=10000;
    if(version===5){
      legacy.feeds[0].qty=8;
      legacy.feedMovements=[{id:'legacy-consume-v5',feedId,kind:'consumption',direction:'out',quantityGrams:2000,occurredOn:'2026-12-17'}];
      expectedGrams=8000;
    }
    if(version===6){
      legacy.feedMovements=[{id:'opening-'+feedId,feedId,kind:'opening',direction:'in',quantityGrams:10000,occurredOn:'2026-12-17'}];
      legacy.feeds[0].qty=999;
    }
    const once=migrate(legacy),twice=migrate(once);
    assert.equal(once.schemaVersion,6);
    assert.equal(twice.schemaVersion,6);
    assert.equal(twice.feedMovements.length,once.feedMovements.length, 'version '+version+' must not append on the second pass');
    assert.equal(JSON.stringify(twice.feedMovements),JSON.stringify(once.feedMovements));
    assert.equal(new Set(twice.feedMovements.map(m=>m.id)).size,twice.feedMovements.length);
    assert.equal(balance(feedId,twice.feedMovements),expectedGrams);
    assert.equal(twice.feeds[0].qty,expectedGrams/1000);
  }
});

test('migration opening and reconciliation identifiers are deterministic across multiple feeds', () => {
  const legacy={schemaVersion:4,feeds:[{id:'feed-a',qty:2.5},{id:'feed-b',qty:7}],feedMovements:[]};
  const once=migrate(legacy),twice=migrate(once);
  assert.deepEqual(once.feedMovements.map(m=>m.id).sort(),['opening-feed-a','opening-feed-b']);
  assert.deepEqual(twice.feedMovements.map(m=>m.id).sort(),['opening-feed-a','opening-feed-b']);
  assert.equal(balance('feed-a',twice.feedMovements),2500);
  assert.equal(balance('feed-b',twice.feedMovements),7000);
});

test('repeated migration preserves idempotency keys and lot references on existing movements', () => {
  const legacy={schemaVersion:6,feeds:[{id:'feed-preserve',qty:3}],feedMovements:[
    {id:'consume-preserve',feedId:'feed-preserve',kind:'consumption',direction:'out',quantityGrams:1000,occurredOn:'2026-12-18',operationId:'op-preserve',lotId:'lot-preserve'},
    {id:'opening-preserve',feedId:'feed-preserve',kind:'opening',direction:'in',quantityGrams:4000,occurredOn:'2026-12-17'}
  ]};
  const once=migrate(legacy),twice=migrate(once);
  assert.equal(twice.feedMovements.length,2);
  const consumption=twice.feedMovements.find(m=>m.id==='consume-preserve');
  assert.equal(consumption.operationId,'op-preserve');
  assert.equal(consumption.lotId,'lot-preserve');
  assert.equal(balance('feed-preserve',twice.feedMovements),3000);
});
