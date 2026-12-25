const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const hs=html.indexOf('function feedMovementBalanceGrams(');
const ms=html.indexOf('function migrateData(raw){');
const me=html.indexOf('function load(){',ms);
const vs=html.indexOf('function validateImportPayload(raw){');
const ve=html.indexOf('function importData(){',vs);
const ie=html.indexOf('function resetData(){',ve);
assert.ok(hs>=0&&ms>hs&&me>ms&&vs>me&&ve>vs&&ie>ve,'ledger helpers, migration and import flow must be defined');
const base={products:[],orders:[],lots:[],feeds:[],health:[],finance:[],consumptions:[],eggs:[],feedMovements:[]};
const source=html.slice(hs,ms)+html.slice(ms,me)+html.slice(vs,ve)+';({migrateData,validateImportPayload})';
const api=vm.runInNewContext('const base='+JSON.stringify(base)+';'+source,{structuredClone,today:()=> '2026-12-18'});

function importHarness(fileContent,confirmValue=true,fileSize=100) {
  const originalDb={products:[{id:'existing',name:'Existing'}],orders:[],lots:[],feeds:[],health:[],finance:[],consumptions:[],eggs:[],feedMovements:[]};
  const alerts=[];
  let saved=0,readerCreated=0;
  class MockFileReader {
    readAsText(file){if(fileContent==='__READ_ERROR__'){this.onerror();return;}this.result=fileContent;this.onload();}
  }
  function Reader(){readerCreated+=1;return new MockFileReader();}
  const context=vm.createContext({
    db:originalDb,
    document:{getElementById:()=>({files:[{size:fileSize}]})},
    FileReader:Reader,
    validateImportPayload:api.validateImportPayload,
    confirm:()=>confirmValue,
    alert:message=>alerts.push(String(message)),
    save:()=>{saved+=1;}
  });
  const importSource=html.slice(ve,ie)+';importData()';
  vm.runInContext(importSource,context);
  return {context,alerts,get saved(){return saved;},get readerCreated(){return readerCreated;},originalDb};
}

test('legacy backup without feedMovements or newer optional collections imports and seeds opening stock',()=>{
  const migrated=api.validateImportPayload({products:[{id:'p1',name:'Pintade'}],lots:[{id:'l1',name:'Lot ancien',date:'2025-01-01'}],feeds:[{id:'feed-old',name:'Croissance',qty:3.25}]});
  assert.equal(migrated.schemaVersion,6);
  assert.equal(migrated.products[0].name,'Pintade');
  assert.equal(migrated.lots[0].birthDate,'');
  assert.equal(migrated.feeds[0].feedType,'Non précisé');
  assert.equal(migrated.feedMovements.length,1);
  assert.equal(migrated.feedMovements[0].id,'opening-feed-old');
  assert.equal(migrated.feedMovements[0].quantityGrams,3250);
});

test('a version 5 backup with existing movements is reconciled once without losing its current stock',()=>{
  const legacy={schemaVersion:5,products:[],orders:[],feeds:[{id:'feed-v5',qty:8}],feedMovements:[
    {id:'old-consume',feedId:'feed-v5',kind:'consumption',direction:'out',quantityGrams:2000,occurredOn:'2026-12-17'}
  ]};
  const first=api.validateImportPayload(legacy);
  const second=api.validateImportPayload(legacy);
  assert.equal(first.feeds[0].qty,8);
  assert.equal(first.feedMovements.length,2);
  assert.equal(second.feedMovements.length,2);
  assert.equal(first.feedMovements[1].id,'migration-v6-reconcile-feed-v5');
  assert.equal(JSON.stringify(first.feedMovements),JSON.stringify(second.feedMovements));
});

test('v6 export-import roundtrip preserves movement keys, lot references, finance and orders',()=>{
  const exported={
    schemaVersion:6,products:[{id:'p1',name:'Pintade'}],orders:[{id:'o1',status:'Livrée',total:32000}],
    lots:[{id:'l1',name:'Lot 1',birthDate:'2026-01-01'}],feeds:[{id:'f1',name:'Aliment',qty:2}],
    feedMovements:[
      {id:'open-f1',feedId:'f1',kind:'opening',direction:'in',quantityGrams:5000,occurredOn:'2026-12-01'},
      {id:'consume-f1',feedId:'f1',kind:'consumption',direction:'out',quantityGrams:3000,occurredOn:'2026-12-18',operationId:'consume-op',lotId:'l1'}
    ],
    finance:[{id:'fin1',amount:1250}],consumptions:[{id:'c1',qty:3,lot:'Lot 1'}],eggs:[{id:'e1',qty:20}],customMetadata:{source:'roundtrip'}
  };
  const imported=api.validateImportPayload(exported);
  const serialized=JSON.stringify(imported);
  const reimported=api.validateImportPayload(JSON.parse(serialized));
  assert.equal(reimported.schemaVersion,6);
  assert.equal(reimported.feeds[0].qty,2);
  assert.equal(reimported.feedMovements.length,2);
  assert.equal(reimported.feedMovements[1].operationId,'consume-op');
  assert.equal(reimported.feedMovements[1].lotId,'l1');
  assert.equal(reimported.finance[0].amount,1250);
  assert.equal(reimported.orders[0].status,'Livrée');
  assert.equal(reimported.customMetadata.source,'roundtrip');
});

test('repeated validation of a legacy backup does not duplicate opening or reconciliation movements',()=>{
  const legacy={products:[],orders:[],feeds:[{id:'f-repeat',qty:4}],feedMovements:[]};
  const first=api.validateImportPayload(legacy);
  const second=api.validateImportPayload(legacy);
  assert.equal(first.feedMovements.length,1);
  assert.equal(second.feedMovements.length,1);
  assert.equal(first.feedMovements[0].id,second.feedMovements[0].id);
});

test('malformed root, unknown-only backup, invalid collection types and unsupported versions are rejected',()=>{
  for(const value of [null,[],{}, {products:[],orders:{}},{products:[],schemaVersion:7},{products:[],schemaVersion:'unknown'}]) assert.throws(()=>api.validateImportPayload(value));
});

test('non-object records and excessive collection sizes are rejected before migration',()=>{
  assert.throws(()=>api.validateImportPayload({products:[null]}));
  assert.throws(()=>api.validateImportPayload({products:Array(5001).fill({})}));
  assert.throws(()=>api.validateImportPayload({products:[],feedMovements:Array(20001).fill({})}));
});

test('malformed feed movement rows, directions, quantities and optional metadata are rejected',()=>{
  const valid={id:'m1',feedId:'f1',kind:'receipt',direction:'in',quantityGrams:1000,occurredOn:'2026-12-18'};
  for(const movement of [
    null,
    {...valid,direction:'sideways'},
    {...valid,quantityGrams:1.5},
    {...valid,quantityGrams:0},
    {...valid,occurredOn:'18/12/2026'},
    {...valid,operationId:42},
    {...valid,lotId:{}}
  ]) assert.throws(()=>api.validateImportPayload({products:[],feedMovements:[movement]}));
  assert.throws(()=>api.validateImportPayload({products:[],feedMovements:{not:'an array'}}));
});

test('unknown metadata and existing financial data survive import migration',()=>{
  const migrated=api.validateImportPayload({products:[],finance:[{id:'f1',amount:1250}],customMetadata:{source:'legacy'}});
  assert.equal(migrated.finance[0].amount,1250);
  assert.equal(migrated.customMetadata.source,'legacy');
});

test('the browser import validates before replacing current data and honors cancellation',()=>{
  const backup=JSON.stringify({products:[{id:'p2',name:'New'}],orders:[]});
  const cancelled=importHarness(backup,false);
  assert.equal(cancelled.context.db.products[0].id,'existing');
  assert.equal(cancelled.saved,0);
  const accepted=importHarness(backup,true);
  assert.equal(accepted.context.db.products[0].id,'p2');
  assert.equal(accepted.context.db.schemaVersion,6);
  assert.equal(accepted.saved,1);
  assert.match(accepted.alerts.join(' '),/Sauvegarde importée/);
});

test('the browser import enforces the file-size ceiling and reports read errors',()=>{
  const tooLarge=importHarness('{}',true,5*1024*1024+1);
  assert.equal(tooLarge.readerCreated,0);
  assert.match(tooLarge.alerts.join(' '),/5 Mo/);
  const readError=importHarness('__READ_ERROR__');
  assert.match(readError.alerts.join(' '),/Lecture du fichier impossible/);
});

test('the export action serializes the complete current schema and names the backup by local date',()=>{
  assert.match(html,/JSON\.stringify\(db,null,2\)/);
  assert.match(html,/afe-ci-sauvegarde-.*\.json/);
  assert.match(html,/function exportData\(\)/);
});

test('legacy finance without type stays unclassified while invalid amounts and duplicate IDs are rejected',()=>{
 const valid={id:'legacy',amount:1250};
 const imported=api.validateImportPayload({finance:[valid]});
 assert.equal(imported.finance[0].type,undefined);
 assert.equal(imported.finance[0].amount,1250);
 for(const entry of [{...valid,amount:1.5},{...valid,amount:true},{...valid,amount:-1},{...valid,type:'unknown'}]) assert.throws(()=>api.validateImportPayload({finance:[entry]}));
 assert.throws(()=>api.validateImportPayload({finance:[valid,valid]}));
 assert.throws(()=>api.validateImportPayload({finance:[{amount:Number.MAX_SAFE_INTEGER},{amount:1}]}));
});
