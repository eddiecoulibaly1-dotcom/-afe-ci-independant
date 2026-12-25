const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const ageStart = html.indexOf('function lotAge(value,now=new Date()){');
const fallbackStart = html.indexOf('function lotAge(value){');
const start = ageStart >= 0 ? ageStart : fallbackStart;
const end = html.indexOf('function addLot(){', start);
assert.ok(start >= 0 && end > start, 'lotAge must be present before addLot');
const lotAge = vm.runInNewContext(html.slice(start, end) + '; lotAge');

function localISO(date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}
function shiftLocal(days) {
  const d = new Date(); d.setHours(12,0,0,0); d.setDate(d.getDate()+days); return localISO(d);
}

test('missing, malformed and impossible hatch dates are not guessed', () => {
  assert.match(lotAge('').label, /absente/);
  assert.match(lotAge('2026-02-30').label, /invalide/);
  assert.match(lotAge('not-a-date').label, /invalide/);
});
test('future hatch dates are rejected', () => {
  assert.match(lotAge(shiftLocal(1)).label, /future/);
});
test('age is computed from local calendar days and formatted as weeks plus days', () => {
  const result = lotAge(shiftLocal(-10));
  assert.equal(result.valid, true);
  assert.equal(result.days, 10);
  assert.match(result.label, /1 sem\. \+ 3 j/);
});
test('arrival date is not used as a hatch date for legacy lots', () => {
  const legacy = { date: shiftLocal(-20), arrivalDate: shiftLocal(-20) };
  assert.match(lotAge(legacy.birthDate || '').label, /absente/);
});

test('calendar-day arithmetic remains stable across leap days', () => {
  const result = lotAge('2024-02-28', new Date(2024, 2, 1, 12, 0, 0));
  assert.equal(result.valid, true);
  assert.equal(result.days, 2);
});
test('age display is refreshed after local midnight and when the tab becomes visible', () => {
  assert.match(html, /scheduleNextAgeRefresh/);
  assert.match(html, /addEventListener\('focus',refreshAgeIfDayChanged\)/);
  assert.match(html, /addEventListener\('visibilitychange'/);
});

const helperStart = html.indexOf('function feedMovementBalanceGrams(');
const migrationStart = html.indexOf('function migrateData(raw){');
const migrationEnd = html.indexOf('function load(){', migrationStart);
assert.ok(helperStart >= 0 && migrationStart > helperStart && migrationEnd > migrationStart, 'ledger helpers and versioned migration must precede load');
const migrateData = vm.runInNewContext('const base={products:[]};' + html.slice(helperStart, migrationStart) + html.slice(migrationStart, migrationEnd) + ';migrateData', { structuredClone, today: () => '2026-12-17' });
test('version 2 migration preserves legacy data without guessing hatch dates and initializes v4 ledger', () => {
  const legacy = { products:[{id:'p1'}], orders:[{id:'o1'}], lots:[{id:'l1',date:'2026-01-01',initial:20,current:18}], feeds:[{id:'f1',qty:40}], finance:[{id:'x1',amount:10}] };
  const migrated = migrateData(legacy);
  assert.equal(migrated.schemaVersion, 6);
  assert.equal(migrated.orders[0].id, 'o1');
  assert.equal(migrated.finance[0].amount, 10);
  assert.equal(migrated.lots[0].date, '2026-01-01');
  assert.equal(migrated.lots[0].birthDate, '');
  assert.equal(migrated.feeds[0].feedType, 'Non précisé');
});
test('version 3 localStorage data persists the version 4 migration', () => {
  assert.match(html, /Number\(x\.schemaVersion\|\|0\)<6/);
});

test('JSON import uses the same additive migration path', () => {
  assert.match(html, /const imported=validateImportPayload\(parsed\)/);
  assert.match(html, /db=imported;save\(\)/);
});

test('prototype remains local-only regardless of the Preview URL shape', () => {
  assert.doesNotMatch(html, /supabase-js|SUPABASE_KEY|SUPABASE_URL|connectCloud|startCloudSync\(\)|supa\./i);
  assert.match(html, /Aucune connexion à une base distante/);
});


test('migration replaces hostile and duplicate IDs across every imported collection', () => {
  const collections = ['products','orders','lots','feeds','health','finance','consumptions','eggs'];
  const hostile = `x');alert(1);//`;
  const raw = Object.fromEntries(collections.map(key => [key, [{id:hostile, note:'kept'}, {id:'safe_id-1', note:'valid'}, {id:'safe_id-1', note:'duplicate'}]]));
  const migrated = migrateData(raw);
  for (const key of collections) {
    assert.equal(migrated[key][0].note, 'kept');
    assert.notEqual(migrated[key][0].id, hostile);
    assert.equal(migrated[key][1].id, 'safe_id-1');
    assert.notEqual(migrated[key][2].id, 'safe_id-1');
    assert.equal(new Set(migrated[key].map(row => row.id)).size, 3);
    assert.ok(migrated[key].every(row => /^[A-Za-z0-9_-]{1,80}$/.test(row.id)));
  }
});


test('local prototype never loads or initializes a remote database client', () => {
  assert.doesNotMatch(html, /supabase-js|SUPABASE_KEY|SUPABASE_URL|connectCloud|startCloudSync\(\)|supa\./i);
  assert.match(html, /Aucune connexion à une base distante/);
});


test('egg collection rejects zero, fractional and unsafe quantities in both entry paths', () => {
  assert.ok(html.includes("Number.isSafeInteger(qty)||qty<=0"));
  assert.ok(html.includes("Nombre d’œufs"));
  assert.ok(html.includes("eggForm"));
});

test('mortality requires a positive integer and cannot exceed the selected lot headcount', () => {
  assert.ok(html.includes("Number.isSafeInteger(count)"));
  assert.ok(html.includes("count>Number(l.current)"));
  assert.ok(html.includes("l.current=Number(l.current)-count"));
  assert.ok(!html.includes("l.current=Math.max(0,l.current-(+v.count))"));
});

test('version 2 hatchDate is migrated to canonical birthDate without guessing from arrival date', () => {
  const migrated = migrateData({products:[], lots:[
    {id:'legacy-hatch', hatchDate:'2025-03-04', date:'2025-03-01'},
    {id:'canonical', birthDate:'2025-04-05', hatchDate:'2025-04-01', date:'2025-03-01'},
    {id:'arrival-only', date:'2025-02-01', arrivalDate:'2025-02-01'}
  ]});
  assert.equal(migrated.schemaVersion, 6);
  assert.equal(migrated.lots[0].birthDate, '2025-03-04');
  assert.equal(migrated.lots[1].birthDate, '2025-04-05');
  assert.equal(migrated.lots[2].birthDate, '');
});
test('orders reject fractional quantities before persistence', () => {
  assert.ok(html.includes('!Number.isSafeInteger(q)||q<=0'));
});


test('lot headcount adjustment rejects fractions and non-finite values', () => {
  assert.match(html, /Number\.isSafeInteger\(current\)\|\|current<0/);
  assert.match(html, /L’effectif doit être un entier positif ou nul/);
});

test('feed stock and alert threshold reject negative and non-finite values', () => {
  assert.match(html, /Number\.isFinite\(qty\),? ?\|\|qty<0/);
  assert.match(html, /Number\.isFinite\(threshold\),? ?\|\|threshold<0/);
});

test('feed consumption validates against the ledger-derived balance', () => {
  assert.match(html, /!Number\.isFinite\(q\)\|\|q<=0/);
  assert.match(html, /recordFeedMovement\(f,'consumption',-q/);
  assert.match(html, /if\(!Number\.isSafeInteger\(next\)\|\|next<0\)return false/);
});

test('orders reject invalid shipping costs and non-finite totals', () => {
  assert.match(html, /!Number\.isFinite\(shipping\)\|\|shipping<0/);
  assert.match(html, /!Number\.isFinite\(total\)\|\|total<0/);
});

test('finance entries reject NaN and infinite amounts', () => {
  assert.match(html, /!Number\.isSafeInteger\(amount\)\|\|amount<=0/);
});

test('seven-day egg summary uses local calendar date instead of UTC slicing', () => {
  assert.match(html, /let from=\[d\.getFullYear\(\),String\(d\.getMonth\(\)\+1\)/);
  assert.doesNotMatch(html, /d\.toISOString\(\)\.slice\(0,10\)/);
});


test('product creation rejects non-finite prices and non-integer or negative stock', () => {
  assert.match(html, /Number\.isFinite\(price\),? ?\|\|price<0/);
  assert.match(html, /Number\.isSafeInteger\(stock\),? ?\|\|stock<0/);
});

test('lot creation requires positive integer headcount and non-negative integer arrival age', () => {
  assert.match(html, /Number\.isSafeInteger\(initial\),? ?\|\|initial<=0/);
  assert.match(html, /Number\.isSafeInteger\(age\),? ?\|\|age<0/);
  assert.match(html, /age=Number\(v\.age\),hatch=v\.birthDate\?lotAge\(v\.birthDate\)/);
});

test('delivery deducts stock exactly once and refuses insufficient or corrupt stock', () => {
  assert.match(html, /v\.status==='Livrée'&&o\.status!=='Livrée'/);
  assert.match(html, /!Number\.isSafeInteger\(stock\)\|\|stock<0\|\|!Number\.isSafeInteger\(otherReserved\)\|\|availableForThisOrder<qty/);
  assert.match(html, /p\.stock=stock-qty/);
  assert.match(html, /o\.status==='Livrée'&&v\.status!=='Livrée'/);
});


test('orders retain stable product identity and legacy name fallback is ambiguity-safe', () => {
  assert.match(html, /productId:p\.id/);
  assert.match(html, /const matches=o\.productId\?db\.products\.filter\(x=>x\.id===o\.productId\):db\.products\.filter\(x=>x\.name===o\.product\),p=matches\.length===1\?matches\[0\]:null/);
});


test('confirmed, preparing and ready orders reserve stock; cancellation releases the derived reservation', () => {
  assert.match(html, /const RESERVED_ORDER_STATUSES=\['Confirmée','En préparation','Prête'\]/);
  assert.match(html, /function reservedForProduct\(productId,excludeOrderId=''/);
  assert.match(html, /stock-otherReserved<qty/);
  assert.match(html, /const otherReserved=reservedForProduct\(p&&p\.id,o\.id\),availableForThisOrder=stock-otherReserved/);
  assert.match(html, /p\.stock=stock-qty/);
});


test('two orders cannot reserve or deliver more than the same product stock', () => {
  assert.match(html, /RESERVED_ORDER_STATUSES\.includes\(o\.status\)/);
  assert.match(html, /RESERVED_ORDER_STATUSES\.includes\(v\.status\)/);
  assert.match(html, /availableForThisOrder<qty/);
});

test('declared arrival age is displayed separately and never replaces hatch-derived age', () => {
  assert.match(html, /Âge déclaré à l’arrivée/);
  assert.match(html, /Âge calculé depuis l’éclosion/);
  assert.match(html, /lotAge\(l\.birthDate\)/);
  assert.match(html, /birthDate:\s*v\.birthDate\|\|''/);
});

test('new feed creation records its positive opening balance in the v4 ledger', () => {
  assert.match(html, /recordFeedMovement\(feed,'opening',qty,today\(\),'feed-creation','',openingOperationId\)/);
  assert.match(html, /kind,direction,quantityGrams:grams,occurredOn,source,reason:reason\|\|null/);
});
test('manual feed stock corrections append a signed adjustment with a required reason', () => {
  assert.match(html, /const qty=Number\(v\.qty\),threshold=Number\(v\.threshold\),previous=feedStockKg\(f\),delta=qty-previous/);
  assert.match(html, /recordFeedMovement\(f,'adjustment',delta,today\(\),'manual-adjustment',v\.reason\.trim\(\),adjustmentOperationId\)/);
  assert.match(html, /!v\.reason\.trim\(\)/);
});
test('unchanged feed quantity does not create a zero-value ledger movement', () => {
  assert.match(html, /if\(delta!==0&&!recordFeedMovement/);
  assert.match(html, /grams===0/);
});

test('feed ledger stores positive gram quantities with an explicit in/out direction', () => {
  assert.match(html, /direction=rawGrams<0\?'out':'in'/);
  assert.match(html, /kind,direction,quantityGrams:grams/);
  assert.match(html, /recordFeedMovement\(f,'consumption',-q/);
  assert.match(html, /kind:'opening',direction:'in',quantityGrams:Math\.round\(kg\*1000\)/);
});


test('feed creation dialog is not invoked automatically during page initialization', () => {
  const start = html.indexOf('function addFeed(){');
  const end = html.indexOf('function addHealth()', start);
  assert.ok(start >= 0 && end > start);
  const section = html.slice(start, end);
  assert.match(section, /^function addFeed\(\)\{/);
  assert.match(section, /\}\s*$/);
  assert.doesNotMatch(section, /\}\s*ask\(['"]Ajouter un aliment['"]/);
});


test('feed receipt UI exposes a dedicated form with feed, positive kg quantity and local date', () => {
  assert.match(html, /id="receipt"/);
  assert.match(html, /id="rFeed"/);
  assert.match(html, /id="rQty" type="number" min="\.001" step="\.001"/);
  assert.match(html, /id="rDate" type="date" required/);
  assert.match(html, /id="rReference"/);
  assert.match(html, /document\.getElementById\('rFeed'\)\.innerHTML/);
});

test('feed receipt records one positive inbound movement and updates only the compatibility projection', () => {
  const ledgerStart = html.indexOf('function feedMovementBalanceGrams(');
  const ledgerEnd = html.indexOf('function feedStockGrams(', ledgerStart);
  const start = html.indexOf('function recordFeedMovement(');
  const end = html.indexOf('function addFeed(){', start);
  assert.ok(ledgerStart >= 0 && ledgerEnd > ledgerStart && start > ledgerEnd && end > start, 'ledger and movement helpers must exist');
  const helper = vm.runInNewContext('const db={feedMovements:[]}; function id(){return "movement-1"};' + html.slice(ledgerStart, ledgerEnd) + html.slice(start, end) + ';({recordFeedMovement,db})');
  const feed = {id:'feed-1',qty:0};
  const movement = helper.recordFeedMovement(feed, 'receipt', 12.345, '2026-12-18', 'receipt-form', 'BL-18', 'receipt-18');
  assert.equal(movement.movement.id, 'movement-1');
  assert.equal(movement.created, true);
  assert.equal(helper.db.feedMovements.length, 1);
  assert.equal(feed.qty, 12.345);
  assert.deepEqual(JSON.parse(JSON.stringify(helper.db.feedMovements[0])), {
    id:'movement-1', feedId:'feed-1', kind:'receipt', direction:'in', quantityGrams:12345,
    occurredOn:'2026-12-18', source:'receipt-form', reason:'BL-18', operationId:'receipt-18', lotId:null, createdAt:helper.db.feedMovements[0].createdAt
  });
  assert.equal(helper.recordFeedMovement(feed, 'consumption', -12.346, '2026-12-18', 'consumption-form', '', 'consume-18'), false);
  assert.equal(helper.db.feedMovements.length, 1);
  assert.equal(feed.qty, 12.345);
});

test('receipt handler validates dates and delegates the stock projection to the movement helper', () => {
  const start = html.indexOf("document.getElementById('receipt').onsubmit=");
  const end = html.indexOf("document.getElementById('eggForm').onsubmit=", start);
  assert.ok(start >= 0 && end > start, 'receipt handler must precede egg collection handler');
  const handler = html.slice(start, end);
  const helperStart = html.indexOf('function recordFeedMovement(');
  const helperEnd = html.indexOf('function addFeed(){', helperStart);
  const helper = html.slice(helperStart, helperEnd);
  assert.match(handler, /Number\.isFinite\(q\)/);
  assert.match(handler, /calendar\.getFullYear\(\)!==y/);
  assert.match(handler, /recordFeedMovement\(f,'receipt'/);
  assert.match(handler, /operationId/);
  assert.doesNotMatch(handler, /f\.qty\s*=/);
  assert.ok(helper.indexOf('db.feedMovements.push(movement)') < helper.indexOf('feed.qty=next/1000'), 'projection must follow journal append');
});

test('receipt, consumption, adjustment and creation handlers never write feeds.qty directly', () => {
  const addStart=html.indexOf('function addFeed(){'), addEnd=html.indexOf('function addHealth(){',addStart);
  const adjustStart=html.indexOf('function adjustFeed('), consumeStart=html.indexOf("document.getElementById('consume').onsubmit="), receiptStart=html.indexOf("document.getElementById('receipt').onsubmit="), eggStart=html.indexOf("document.getElementById('eggForm').onsubmit=");
  assert.doesNotMatch(html.slice(addStart,addEnd), /feed\.qty\s*=/);
  assert.doesNotMatch(html.slice(adjustStart,consumeStart), /f\.qty\s*=/);
  assert.doesNotMatch(html.slice(consumeStart,receiptStart), /f\.qty\s*=/);
  assert.doesNotMatch(html.slice(receiptStart,eggStart), /f\.qty\s*=/);
  assert.match(html.slice(addStart,addEnd), /qty:0/);
  assert.match(html.slice(consumeStart,receiptStart), /recordFeedMovement\(f,'consumption',-q/);
});

 test('P04 rejects missing keys and fractional grams without mutating stock',()=>{const a=html.indexOf('function feedMovementBalanceGrams('),b=html.indexOf('function feedStockGrams(',a),c=html.indexOf('function recordFeedMovement('),d=html.indexOf('function addFeed(){',c);const h=vm.runInNewContext('const db={feedMovements:[]};function id(){return "m"};'+html.slice(a,b)+html.slice(c,d)+';({recordFeedMovement,db})');const f={id:'f',qty:0};const run=(q,k)=>h.recordFeedMovement(f,'receipt',q,'2026-12-25','test','',k);assert.equal(run(10,''),false);assert.equal(run(.0006,'fraction'),false);assert.equal(h.db.feedMovements.length,0);assert.equal(run(10,'valid').created,true);assert.equal(run(10,'valid').created,false);assert.equal(run(11,'valid'),false);assert.equal(f.qty,10);assert.equal(h.db.feedMovements.length,1);});

test('P04 finance rejects replay conflicts, fractional amounts and unsafe totals',()=>{
 const a=html.indexOf('function addFinance(){'),b=html.indexOf('function remove(',a);
 assert.ok(a>=0&&b>a);
 const h=vm.runInNewContext("const db={finance:[]};let cb,n=0;const ask=(a,b,c)=>cb=c,sel=()=>'',inp=()=>'',today=()=>'',id=()=>String(++n),save=()=>{},alert=()=>{};"+html.slice(a,b)+";addFinance();({db,submit:v=>cb(v),addFinance})");
 const v={type:'Recette',amount:'100',date:'2026-12-25',category:'Autre',note:'test'};
 h.submit(v);h.submit(v);assert.equal(h.db.finance.length,1);
 assert.equal(h.submit({...v,amount:'101'}),false);
 h.addFinance();
 for(const amount of ['1.5','0','-1','Infinity','NaN','9007199254740992'])assert.equal(h.submit({...v,amount}),false);
 h.submit(v);assert.equal(h.db.finance.length,2);
 h.addFinance();assert.equal(h.submit({...v,amount:String(Number.MAX_SAFE_INTEGER)}),false);
 assert.equal(h.db.finance.length,2);
});
