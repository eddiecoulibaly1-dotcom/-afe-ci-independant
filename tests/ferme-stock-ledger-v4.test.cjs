const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('index.html','utf8');

test('v4 migration creates one opening movement per positive legacy feed stock',()=>{
 assert.match(source,/y\.feedMovements=Array\.isArray\(y\.feedMovements\)\?y\.feedMovements:\[\]/);
 assert.match(source,/kind:'opening'/);
 assert.match(source,/Math\.round\(kg\*1000\)/);
 assert.match(source,/y\.schemaVersion=4/);
});

test('consumption validates and records integer grams before updating legacy projection',()=>{
 assert.match(source,/const grams=Math\.round\(q\*1000\)/);
 assert.match(source,/kind:'consumption'/);
 assert.match(source,/quantityGrams:grams/);
 assert.match(source,/feedId:String\(f\.id\)/);
});

test('migration does not reconstruct old consumption history as new movements',()=>{
 const migration=source.slice(source.indexOf('function migrateData'),source.indexOf('function load()'));
 assert.doesNotMatch(migration,/y\.consumptions\.map/);
});
