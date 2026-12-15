'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

process.env.TZ = 'America/Los_Angeles';
const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
const localStart = html.indexOf('function localDateKey(');
const start = html.indexOf('function today(){');
const end = html.indexOf('function formatSubjectAge(', start);
assert.notEqual(localStart, -1, 'localDateKey() must exist in the application');
assert.notEqual(start, -1, 'today() must exist in the application');
assert.notEqual(end, -1, 'age formatter must follow the age calculator');
const localEnd = html.indexOf('function today()', localStart);
assert.notEqual(localEnd, -1, 'today() must follow localDateKey()');
const ageSource = html.slice(localStart, localEnd) + html.slice(start, end);

function helpers(now) {
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = { Date: FixedDate };
  vm.createContext(context);
  vm.runInContext(ageSource + ';this.result={today,ageDaysFromHatch};', context);
  return context.result;
}

test('today() uses the local calendar date, not the UTC date', () => {
  const h = helpers('2026-12-15T02:30:00Z');
  assert.equal(h.today(), '2026-12-14');
});

test('age is exact in local calendar days, including leap day', () => {
  const h = helpers('2024-03-01T12:00:00');
  assert.equal(h.ageDaysFromHatch('2024-02-29'), 1);
  assert.equal(h.ageDaysFromHatch('2024-02-23'), 7);
});

test('invalid, impossible and future hatch dates are not assigned an age', () => {
  const h = helpers('2026-12-14T12:00:00');
  assert.equal(h.ageDaysFromHatch('2026-02-30'), null);
  assert.equal(h.ageDaysFromHatch('not-a-date'), null);
  assert.equal(h.ageDaysFromHatch('2026-12-15'), null);
});

test('an empty hatch date remains unknown rather than using arrival date', () => {
  const h = helpers('2026-12-14T12:00:00');
  assert.equal(h.ageDaysFromHatch(''), null);
});
