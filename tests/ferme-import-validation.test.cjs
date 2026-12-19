const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const ms=html.indexOf('function migrateData(raw){');
const me=html.indexOf('function load(){',ms);
const vs=html.indexOf('function validateImportPayload(raw){');
const ve=html.indexOf('function importData(){',vs);
assert.ok(ms>=0&&me>ms&&vs>me&&ve>vs,'migration and import validator must be defined');
const source=html.slice(ms,me)+html.slice(vs,ve)+';({migrateData,validateImportPayload})';
const base={products:[],orders:[],lots:[],feeds:[],health:[],finance:[],consumptions:[],eggs:[]};
const api=vm.runInNewContext('const base='+JSON.stringify(base)+';'+source,{structuredClone,today:()=> '2026-12-17'});
test('legacy export with required arrays and omitted optional collections remains importable',()=>{
 const migrated=api.validateImportPayload({products:[{id:'p1',name:'Pintade'}],orders:[],lots:[{id:'l1',date:'2025-01-01'}]});
 assert.equal(migrated.schemaVersion,5);
 assert.equal(migrated.products[0].name,'Pintade');
 assert.equal(migrated.lots[0].birthDate,'');
 assert.deepEqual(Array.from(migrated.eggs),[]);
});
test('malformed root, missing required collections and non-array collections are rejected',()=>{
 for(const value of [null,[],{}, {products:[],orders:{}}]) assert.throws(()=>api.validateImportPayload(value));
});
test('non-object records and excessive collection sizes are rejected before migration',()=>{
 assert.throws(()=>api.validateImportPayload({products:[null],orders:[]}));
 assert.throws(()=>api.validateImportPayload({products:Array(5001).fill({}),orders:[]}));
});
test('unknown metadata and existing financial data survive import migration',()=>{
 const migrated=api.validateImportPayload({products:[],orders:[],finance:[{id:'f1',amount:1250}],customMetadata:{source:'legacy'}});
 assert.equal(migrated.finance[0].amount,1250);
 assert.equal(migrated.customMetadata.source,'legacy');
});
test('the browser import enforces a file-size ceiling and validates before replacing db',()=>{
 assert.match(html,/file\.size>5\*1024\*1024/);
 assert.match(html,/const imported=validateImportPayload\(parsed\)/);
 assert.ok(html.indexOf('const imported=validateImportPayload(parsed)')<html.indexOf('db=imported;save()'));
});
