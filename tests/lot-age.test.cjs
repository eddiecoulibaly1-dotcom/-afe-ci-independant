const test=require('node:test');
const assert=require('node:assert/strict');
const {calculateAge,localDateISO,parseISODate}=require('../ferme-lot-age.js');

test('date réelle d’éclosion: âge en jours et semaines + jours',()=>{
  assert.deepEqual(calculateAge('2026-12-01','2026-12-20'),{status:'ok',days:19,weeks:2,remainingDays:5});
});
test('éclosion le jour courant donne zéro jour',()=>{
  assert.deepEqual(calculateAge('2026-12-20','2026-12-20'),{status:'ok',days:0,weeks:0,remainingDays:0});
});
test('lots historiques sans date restent sans âge inféré',()=>{
  assert.deepEqual(calculateAge('','2026-12-20'),{status:'unknown'});
});
test('dates impossibles et formats non canoniques sont invalides',()=>{
  assert.equal(calculateAge('2026-02-30','2026-03-01').status,'invalid');
  assert.equal(calculateAge('01/12/2026','2026-12-20').status,'invalid');
  assert.equal(parseISODate('2026-13-01'),null);
});
test('date future est explicitement refusée',()=>{
  assert.deepEqual(calculateAge('2026-12-21','2026-12-20'),{status:'future'});
});
test('conversion date locale ne dépend pas de toISOString UTC',()=>{
  const d=new Date(2026,11,20,0,15);
  assert.equal(localDateISO(d),'2026-12-20');
});

test('migration additive préserve les champs historiques et n’infère pas la date',()=>{
  const legacy=[{id:'lot-1',date:'2026-12-10',age:4,custom:'preserve'},{id:'lot-2',hatchDate:'2026-12-01'}];
  const migrated=require('../ferme-lot-age.js').migrateLots(legacy);
  assert.deepEqual(migrated[0],{id:'lot-1',date:'2026-12-10',age:4,custom:'preserve',hatchDate:''});
  assert.equal(migrated[1].hatchDate,'2026-12-01');
  assert.equal(migrated[0].date,'2026-12-10');
});
test('migration répétée ne duplique pas les champs ni les lots',()=>{
  const once=require('../ferme-lot-age.js').migrateLots([{id:'x',hatchDate:'2026-12-01'}]);
  const twice=require('../ferme-lot-age.js').migrateLots(once);
  assert.deepEqual(twice,once);
  assert.equal(twice.length,1);
});
