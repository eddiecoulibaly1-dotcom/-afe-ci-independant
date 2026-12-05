import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const pick = (name, next) => {
  const start = html.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, name + ' exists');
  const end = next ? html.indexOf('function ' + next + '(', start) : html.indexOf('\n', start);
  return html.slice(start, end === -1 ? html.length : end);
};
const source = [
  pick('localDateString', 'today'),
  pick('parseLocalDateOnly', 'calculateLotAge'),
  pick('calculateLotAge', 'refreshAges')
].join('\n');
const context = {};
vm.runInNewContext(source + '\nglobalThis.age = calculateLotAge;', context);
const age = (date, now) => context.age(date, new Date(now));

test('calculates full weeks and remaining days from the hatch date', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(age('2026-11-28','2026-12-05T12:00:00Z'))), {status:'ok',days:7,weeks:1,remainingDays:0,label:'7 jour(s) · 1 sem. 0 j.'});
  assert.equal(age('2026-12-01','2026-12-05T12:00:00Z').days,4);
});
test('rejects invalid and future hatch dates and preserves unknown historical dates', () => {
  assert.equal(age('2026-02-30','2026-12-05').status,'invalid');
  assert.equal(age('2026-12-06','2026-12-05').status,'future');
  assert.equal(age('','2026-12-05').status,'unknown');
});
test('uses calendar dates in local timezone, not elapsed 24-hour intervals', () => {
  const result = age('2026-12-04','2026-12-05T00:05:00+00:00');
  assert.equal(result.days,1);
});
test('migration is additive and leaves arrival date distinct from hatch date', () => {
  assert.match(html,/const DATA_VERSION=2/);
  assert.match(html,/hatchDate:typeof l\.hatchDate==='string'\?l\.hatchDate:''/);
  assert.match(html,/Date de mise en lot \/ achat/);
  assert.match(html,/Date réelle d’éclosion/);
  assert.ok(html.includes('db=migrateData(x)'), 'imports must pass through the additive migration');
});
