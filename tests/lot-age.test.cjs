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

test('both egg entry points reject zero, fractional and future-dated collections', () => {
  assert.match(html, /!Number\.isSafeInteger\(\+v\.qty\)\|\|\+v\.qty<1\|\|!parseLocalDate\(v\.date\)\|\|v\.date>today\(\)/);
  assert.match(html, /!Number\.isSafeInteger\(qty\)\|\|qty<1\|\|!parseLocalDate\(date\)\|\|date>today\(\)/);
});

test('both egg forms expose a minimum quantity of one', () => {
  assert.match(html, /id="eQty" type="number" min="1" step="1" required/);
  assert.match(html, /inp\\('qty','Nombre d’œufs','number','1','min="1" step="1" required'\\)/);
});
