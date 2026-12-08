const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(new URL('../index.html', 'file://' + __filename), 'utf8');
const start = html.indexOf('function localDateKey(');
const end = html.indexOf('function go(', start);
assert.ok(start >= 0 && end > start, 'lot-age helpers must remain present in index.html');
const helpers = html.slice(start, end) + '\nthis.api = { localDateKey, today, parseLocalDate, lotAge };';
const sandbox = { Date, Math };
vm.runInNewContext(helpers, sandbox);
const { parseLocalDate, lotAge, localDateKey } = sandbox.api;

test('calendar parser rejects malformed and impossible dates', () => {
  assert.equal(parseLocalDate('2026-02-29'), null);
  assert.equal(parseLocalDate('2026-13-01'), null);
  assert.equal(parseLocalDate('26-01-01'), null);
  assert.deepEqual(JSON.parse(JSON.stringify(parseLocalDate('2024-02-29'))), { y: 2024, m: 2, d: 29 });
});

test('age uses hatch date only and returns exact weeks plus days', () => {
  const age = lotAge({ hatchDate: '2026-11-30', date: '2026-12-07' }, new Date(2026, 11, 8, 12));
  assert.equal(age.days, 8);
  assert.equal(age.weeks, 1);
  assert.equal(age.remainder, 1);
  assert.equal(age.label, '8 j · 1 sem. + 1 j');
});

test('missing, invalid and future hatch dates never fall back to arrival date', () => {
  assert.equal(lotAge({ hatchDate: '', date: '2026-12-01' }, new Date(2026, 11, 8)).label, 'Non renseigné');
  assert.equal(lotAge({ hatchDate: '2026-02-30', date: '2026-01-01' }, new Date(2026, 11, 8)).days, null);
  assert.equal(lotAge({ hatchDate: '2026-12-09', date: '2020-01-01' }, new Date(2026, 11, 8)).label, 'Date future à corriger');
});

test('date key is derived from local calendar fields, not UTC ISO slicing', () => {
  const local = new Date(2026, 11, 8, 0, 5);
  assert.equal(localDateKey(local), '2026-12-08');
});

test('versioned additive migration preserves existing lots and fills hatchDate blank', () => {
  const loadStart = html.indexOf('function load(){');
  const loadEnd = html.indexOf('function save(){', loadStart);
  assert.ok(loadStart >= 0 && loadEnd > loadStart, 'load migration must exist');
  const loadSource = html.slice(loadStart, loadEnd);
  assert.match(loadSource, /schemaVersion/);
  assert.match(loadSource, /hatchDate:typeof l\.hatchDate==='string'\?l\.hatchDate:''/);
  assert.match(loadSource, /\.\.\.x/);
  assert.doesNotMatch(loadSource, /hatchDate\s*:\s*l\.date/);
});
