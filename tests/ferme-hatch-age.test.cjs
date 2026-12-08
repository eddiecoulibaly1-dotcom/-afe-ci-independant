const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('function parseLocalDate(');
const end = html.indexOf('function go(', start);
assert.notEqual(start, -1, 'parseLocalDate must exist in the application');
assert.notEqual(end, -1, 'age helpers must end before navigation helper');
const source = html.slice(start, end) + '\nthis.ageApi = { parseLocalDate, lotAge };';
const context = { Date, Math };
vm.createContext(context);
vm.runInContext(source, context);
const { parseLocalDate, lotAge } = context.ageApi;

test('accepts a real calendar date and rejects impossible dates', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(parseLocalDate('2026-02-28'))), { y: 2026, m: 2, d: 28 });
  assert.equal(parseLocalDate('2026-02-30'), null);
  assert.equal(parseLocalDate('2026-13-01'), null);
  assert.equal(parseLocalDate('not-a-date'), null);
});

test('calculates exact days and weeks plus remainder from local calendar dates', () => {
  const result = lotAge({ hatchDate: '2026-12-01' }, new Date(2026, 11, 8, 12));
  assert.equal(result.days, 7);
  assert.equal(result.weeks, 1);
  assert.equal(result.remainder, 0);
});

test('handles partial weeks without rounding up', () => {
  const result = lotAge({ hatchDate: '2026-12-02' }, new Date(2026, 11, 8, 12));
  assert.equal(result.days, 6);
  assert.equal(result.weeks, 0);
  assert.equal(result.remainder, 6);
});

test('keeps historical lots without a hatch date explicitly unknown', () => {
  assert.equal(lotAge({ date: '2026-11-01' }, new Date(2026, 11, 8)).label, 'Non renseigné');
});

test('flags invalid and future hatch dates instead of showing a negative age', () => {
  assert.match(lotAge({ hatchDate: '2026-02-30' }, new Date(2026, 11, 8)).label, /invalide/i);
  assert.match(lotAge({ hatchDate: '2026-12-09' }, new Date(2026, 11, 8)).label, /future/i);
});

test('uses calendar-day arithmetic across daylight-saving boundaries', () => {
  const result = lotAge({ hatchDate: '2026-03-28' }, new Date(2026, 2, 30, 12));
  assert.equal(result.days, 2);
});
