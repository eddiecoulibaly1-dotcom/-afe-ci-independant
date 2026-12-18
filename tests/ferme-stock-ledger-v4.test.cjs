const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('index.html','utf8');

test('legacy stock migration creates opening movements before v6 reconciliation',()=>{
 assert.match(source,/y\.feedMovements=Array\.isArray\(y\.feedMovements\)\?y\.feedMovements:\[\]/);
 assert.match(source,/kind:'opening'/);
 assert.match(source,/Math\.round\(kg\*1000\)/);
 assert.match(source,/y\.schemaVersion=6/);
});

test('consumption validates and records integer grams before updating legacy projection',()=>{
 assert.match(source,/const rawGrams=Math\.round\(Number\(quantityKg\)\*1000\)/);
 assert.match(source,/recordFeedMovement\(f,'consumption',-q/);
 assert.match(source,/quantityGrams:grams/);
 assert.match(source,/feedId:String\(feed\.id\)/);
});

test('migration does not reconstruct old consumption history as new movements',()=>{
 const migration=source.slice(source.indexOf('function migrateData'),source.indexOf('function load()'));
 assert.doesNotMatch(migration,/y\.consumptions\.map/);
});

test('v5 compatibility pass fills only feeds with no existing ledger movement before v6 reconciliation',()=>{
 const migration=source.slice(source.indexOf('function migrateData'),source.indexOf('function load()'));
 assert.match(migration,/y\.feedMovements\.some\(m=>m&&String\(m\.feedId\)===feedId\)/);
 assert.match(migration,/if\(!hasAnyMovement&&Number\.isFinite\(kg\)&&kg>0\)/);
 assert.match(migration,/source:'migration-v5'/);
 assert.match(migration,/y\.schemaVersion=6/);
});

test('v6 migration persistence guard upgrades previously-versioned data',()=>{
 assert.match(source,/if\(Number\(x\.schemaVersion\|\|0\)<6\)localStorage\.setItem\(KEY,JSON\.stringify\(y\)\)/);
});

test('v5 migration does not synthesize an opening when a feed already has consumption history',()=>{
 const migration=source.slice(source.indexOf('function migrateData'),source.indexOf('function load()'));
 assert.match(migration,/hasAnyMovement/);
 assert.doesNotMatch(migration,/y\.feedMovements\.length===0/);
});
