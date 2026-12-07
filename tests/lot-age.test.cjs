const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('function parseLocalDate');
const end = html.indexOf('function go(', start);
assert.ok(start >= 0 && end > start, 'lot age helpers must exist in index.html');
const api = vm.runInNewContext(html.slice(start, end) + ';({parseLocalDate, lotAge})');
test('rejects impossible and malformed local dates', () => { assert.equal(api.parseLocalDate('2026-02-30'), null); assert.equal(api.parseLocalDate('not-a-date'), null); assert.equal(api.parseLocalDate('2026-02-28').d, 28); });
test('calculates exact days and weeks plus remainder', () => { const r=api.lotAge({hatchDate:'2026-11-27'},new Date(2026,11,4,12)); assert.equal(r.days,7); assert.equal(r.label,'7 j · 1 sem. + 0 j'); });
test('does not infer hatch date from arrival or legacy age', () => { assert.equal(api.lotAge({date:'2026-11-01',age:30},new Date(2026,11,4)).label,'Non renseigné'); });
test('flags future hatch dates', () => { assert.equal(api.lotAge({hatchDate:'2026-12-05'},new Date(2026,11,4)).label,'Date future à corriger'); });
test('handles leap day and year boundary', () => { assert.equal(api.lotAge({hatchDate:'2024-02-29'},new Date(2024,2,1)).days,1); assert.equal(api.lotAge({hatchDate:'2025-12-31'},new Date(2026,0,1)).days,1); });

test('refreshes lot age display when the page becomes visible again', () => { assert.match(html, /addEventListener\('visibilitychange',[\s\S]*?ageDay=today\(\);render\(\)/); });

test('keeps the Preview prototype offline from the production Supabase catalog', () => { assert.doesNotMatch(html, /cyelvzywwqymxnziupxk\.supabase\.co|createClient\(|supa\.from\(/); assert.match(html, /catalogue distant est désactivé sur cette version de test/); });


test('rejects invalid mortality counts before changing the lot headcount', () => {
  const start = html.indexOf('function addHealth()');
  const end = html.indexOf('function addFinance()', start);
  assert.ok(start >= 0 && end > start, 'health entry handler must exist');
  const handler = html.slice(start, end);
  assert.match(handler, /Number\.isSafeInteger\(count\)\|\|count<=0/);
  assert.match(handler, /v\.type==='Mortalité'&&\(!l\|\|count>Number\(l\.current\)\)/);
  assert.match(handler, /if\(v\.type==='Mortalité'\)l\.current=Number\(l\.current\)-count/);
  assert.doesNotMatch(handler, /Math\.max\(0,l\.current-/);
});


test('egg collection dialog requires a positive whole count and a valid non-future local date', () => {
  const start = html.indexOf('function addEgg()');
  const end = html.indexOf('function renderEggs()', start);
  assert.ok(start >= 0 && end > start, 'egg dialog handler must exist');
  const handler = html.slice(start, end);
  assert.match(handler, /Number\.isSafeInteger\(qty\)\|\|qty<=0/);
  assert.match(handler, /!parseLocalDate\(v\.date\)\|\|v\.date>today\(\)/);
  assert.match(handler, /qty:qty/);
  assert.doesNotMatch(handler, /if\(\+v\.qty<0\)/);
});

test('egg collection form applies the same quantity and date invariants', () => {
  const start = html.indexOf("document.getElementById('eggForm').onsubmit");
  const end = html.indexOf('function exportData()', start);
  assert.ok(start >= 0 && end > start, 'egg form handler must exist');
  const handler = html.slice(start, end);
  assert.match(handler, /Number\.isSafeInteger\(qty\)\|\|qty<=0/);
  assert.match(handler, /!parseLocalDate\(date\)\|\|date>today\(\)/);
  assert.match(html, /id="eQty" type="number" min="1" step="1" required/);
  assert.match(handler, /qty:qty/);
});


test('normalizes legacy and imported backups additively to schema v3', () => {
  const start = html.indexOf('function normalizeFarmData');
  const end = html.indexOf('function load()', start);
  assert.ok(start >= 0 && end > start, 'shared backup normalizer must exist');
  const base = { products: [{ id: 'p1' }], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] };
  const normalize = vm.runInNewContext('const base=' + JSON.stringify(base) + ';' + html.slice(start, end) + ';normalizeFarmData', { structuredClone: value => JSON.parse(JSON.stringify(value)) });
  const legacy = { products: [{ id: 'p2' }], lots: [{ id: 'l1', date: '2026-01-01', age: 20 }], customField: 'preserved' };
  const migrated = normalize(legacy);
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(migrated.customField, 'preserved');
  assert.equal(migrated.lots[0].date, '2026-01-01');
  assert.equal(migrated.lots[0].hatchDate, '');
  assert.deepEqual(Array.from(migrated.products, p => p.id), ['p2']);
  assert.ok(Array.isArray(migrated.eggs));
  const malformed = normalize({ products: {}, orders: null, lots: 'bad' });
  assert.ok(Array.isArray(malformed.products));
  assert.ok(Array.isArray(malformed.orders));
  assert.ok(Array.isArray(malformed.lots));
});

test('uses the same versioned normalizer for local load and JSON import', () => {
  assert.match(html, /function load\(\)\{[\s\S]*?normalizeFarmData\(raw\)/);
  assert.match(html, /db=normalizeFarmData\(x\);save\(\);alert\('Sauvegarde importée\.'\)/);
  assert.match(html, /y\.schemaVersion=3/);
});


test('persists schema version 3 after every local save', () => {
  assert.match(html, /function save\(\)\{db\.schemaVersion=3;localStorage\.setItem\(KEY,JSON\.stringify\(db\)\);render\(\)\}/);
});

test('escapes dialog titles before inserting them into the DOM', () => { const start = html.indexOf('function ask('); const end = html.indexOf('const inp=', start); assert.ok(start >= 0 && end > start, 'dialog helper must exist'); assert.match(html.slice(start, end), /<h3>\$\{esc\(title\)\}<\/h3>/); });
