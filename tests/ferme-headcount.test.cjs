const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');

function healthApi(lots) {
  const start=html.indexOf('function addHealth(){');
  const end=html.indexOf('function addFinance(){',start);
  assert.ok(start>=0&&end>start,'health handler must precede finance handler');
  const db={lots,health:[]};
  let callback=null,saved=0,alerts=[];
  const api=vm.runInNewContext(html.slice(start,end)+';addHealth()',{
    db,
    ask:(title,fields,fn)=>{callback=fn;},
    sel:()=>'',inp:()=>'',id:()=>'health-record-1',
    today:()=>'2026-12-18',save:()=>{saved+=1;},
    alert:message=>alerts.push(String(message))
  });
  return {db,submit:value=>callback(value),get saved(){return saved;},alerts};
}

function headcountApi(lots) {
  const start=html.indexOf('function lotHeadcountSummary(){');
  const end=html.indexOf('function updateOrder(',start);
  assert.ok(start>=0&&end>start,'headcount summary helper must precede order update');
  const db={lots};
  return vm.runInNewContext(html.slice(start,end)+';lotHeadcountSummary()', {db});
}

function adjustLotApi(lots,id) {
  const start=html.indexOf('function adjustLot(');
  const end=html.indexOf('function adjustFeed(',start);
  assert.ok(start>=0&&end>start,'lot adjustment handler must precede feed adjustment');
  const db={lots};
  let callback=null,saved=0,alerts=[];
  vm.runInNewContext(html.slice(start,end)+';adjustLot('+JSON.stringify(id)+')',{
    db,
    ask:(title,fields,fn)=>{callback=fn;},
    inp:()=>'',save:()=>{saved+=1;},alert:message=>alerts.push(String(message))
  });
  return {db,submit:value=>callback(value),get saved(){return saved;},alerts};
}

test('mortality decrements only the selected lot by the exact integer count', () => {
  const lots=[
    {id:'lot-a',name:'Pintade',current:9},
    {id:'lot-b',name:'Pintade',current:5}
  ];
  const api=healthApi(lots);
  api.submit({type:'Mortalité',lot:'lot-b',count:'2',date:'2026-12-18',note:'test'});
  assert.equal(lots[0].current,9);
  assert.equal(lots[1].current,3);
  assert.equal(api.db.health.length,1);
  assert.equal(api.db.health[0].lotId,'lot-b');
  assert.equal(api.db.health[0].lot,'Pintade');
  assert.equal(api.db.health[0].count,2);
  assert.equal(api.saved,1);
});

test('mortality rejects zero, negative, fractional, nonnumeric and excessive counts without mutation', () => {
  for (const count of ['0','-1','1.5','NaN','Infinity','4']) {
    const lots=[{id:'lot-1',name:'Pintade',current:3}];
    const api=healthApi(lots);
    const result=api.submit({type:'Mortalité',lot:'lot-1',count,date:'2026-12-18'});
    assert.equal(result,false,'count '+count+' must be rejected');
    assert.equal(lots[0].current,3);
    assert.equal(api.db.health.length,0);
    assert.equal(api.saved,0);
    assert.ok(api.alerts.length>0);
  }
});

test('mortality rejects corrupted, negative or fractional current headcounts', () => {
  for (const current of [NaN,-1,2.5,'broken']) {
    const lots=[{id:'lot-1',name:'Pintade',current}];
    const api=healthApi(lots);
    const result=api.submit({type:'Mortalité',lot:'lot-1',count:'1',date:'2026-12-18'});
    assert.equal(result,false);
    assert.equal(api.db.health.length,0);
    assert.equal(api.saved,0);
  }
});

test('mortality cannot be recorded without a valid selected lot', () => {
  const api=healthApi([{id:'lot-1',name:'Pintade',current:3}]);
  const result=api.submit({type:'Mortalité',lot:'Non précisé',count:'1',date:'2026-12-18'});
  assert.equal(result,false);
  assert.equal(api.db.health.length,0);
});

test('vaccination and non-mortality health events do not decrement headcount', () => {
  const lots=[{id:'lot-1',name:'Pintade',current:5}];
  const api=healthApi(lots);
  api.submit({type:'Vaccination',lot:'lot-1',count:'5',date:'2026-12-18'});
  assert.equal(lots[0].current,5);
  assert.equal(api.db.health.length,1);
  assert.equal(api.db.health[0].lotId,'lot-1');
  assert.equal(api.saved,1);
});

test('headcount summary returns exact totals and rejects invalid or overflowing lot counts', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(headcountApi([{current:4},{current:6}]))),{valid:true,total:10});
  for (const lots of [[{current:-1}],[{current:1.5}],[{current:NaN}],[{current:Number.MAX_SAFE_INTEGER},{current:1}]]) {
    assert.equal(headcountApi(lots).valid,false);
  }
});

test('manual headcount correction accepts zero but rejects negative and fractional values', () => {
  const lots=[{id:'lot-1',name:'Pintade',current:4}];
  const zero=adjustLotApi(lots,'lot-1');
  zero.submit({current:'0'});
  assert.equal(lots[0].current,0);
  assert.equal(zero.saved,1);
  const invalid=adjustLotApi(lots,'lot-1');
  assert.equal(invalid.submit({current:'1.5'}),false);
  assert.equal(lots[0].current,0);
  assert.equal(invalid.saved,0);
});

test('health form resolves lots by stable id even when names are duplicated', () => {
  assert.match(html,/db\.lots\.map\(l=>l\.id\+'\\|'\+l\.name\)/);
  assert.match(html,/lotId\?db\.lots\.find\(l=>l\.id===lotId\):null/);
  assert.match(html,/lotId:lotId\|\|null/);
});

test('dashboard flags invalid aggregate headcounts instead of displaying NaN', () => {
  assert.match(html,/function lotHeadcountSummary\(\)/);
  assert.match(html,/textContent=headcount\.valid\?animals:'Incohérent'/);
  assert.match(html,/Effectif invalide : vérifier les lots/);
});
