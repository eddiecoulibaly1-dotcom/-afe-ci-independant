const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
test('lot cards expose an accessible detail view',()=>{assert.match(html,/onclick="viewLot/);assert.match(html,/function viewLot\(i\)/);assert.match(html,/setAttribute\('aria-modal','true'\)/)});
test('lot detail derives age from real hatch date and separates arrival date',()=>{assert.match(html,/formatSubjectAge\(l\.birthDate\|\|l\.hatchDate\)/);assert.match(html,/Date d’arrivée/);assert.match(html,/Date réelle d’éclosion/)});
test('lot detail escapes user-controlled values',()=>{assert.match(html,/esc\(l\.name\)/);assert.match(html,/esc\(h\.note\|\|''\)/);assert.match(html,/esc\(l\.species\|\|'Non précisée'\)/)});
test('lot detail summarizes records for the selected lot',()=>{assert.match(html,/h\.type==='Mortalité'&&h\.lot===l\.name/);assert.match(html,/c\.lot===l\.name/);assert.match(html,/e\.lot===l\.name/)});
