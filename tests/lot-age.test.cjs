const test=require('node:test');const assert=require('node:assert/strict');const {ageDaysFromHatch,formatSubjectAge,todayLocalISO,parseLocalDate}=require('../lot-age.js');
test('calcule zéro jour le jour de l’éclosion',()=>assert.equal(ageDaysFromHatch('2026-12-03',new Date(2026,11,3,12)),0));
test('calcule jours et semaines + jours',()=>{assert.equal(ageDaysFromHatch('2026-11-20',new Date(2026,11,3,12)),13);assert.equal(formatSubjectAge('2026-11-20',new Date(2026,11,3,12)),'13 jour(s) · 1 semaine(s) et 6 jour(s)')});
test('rejette dates impossibles, mal formées et futures',()=>{assert.equal(parseLocalDate('2026-02-30'),null);assert.equal(ageDaysFromHatch('03/12/2026',new Date(2026,11,3)),null);assert.equal(ageDaysFromHatch('2026-12-04',new Date(2026,11,3)),null)});
test('reste exact au passage d’heure locale',()=>assert.equal(ageDaysFromHatch('2026-03-07',new Date(2026,2,9,12)),2));
test('utilise la date civile locale plutôt que UTC',()=>assert.equal(todayLocalISO(new Date(2026,11,3,0,15)),'2026-12-03'));
