const assert = require('node:assert/strict');
const {
  ageDaysFromHatch,
  formatSubjectAge,
  todayLocalISO
} = require('../lot-age.js');

const today = new Date();
const localDate = (offset) => {
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
};

assert.equal(ageDaysFromHatch(localDate(0), today), 0);
assert.equal(ageDaysFromHatch(localDate(1), today), 1);
assert.equal(ageDaysFromHatch(localDate(8), today), 8);
assert.equal(ageDaysFromHatch('not-a-date', today), null);
assert.equal(ageDaysFromHatch('2026-02-30', today), null);
assert.equal(ageDaysFromHatch(localDate(-1), today), null);
assert.equal(formatSubjectAge(localDate(8), today), '8 jour(s) · 1 semaine(s) et 1 jour(s)');
assert.equal(formatSubjectAge('', today), 'Date d’éclosion non renseignée');
assert.equal(todayLocalISO(today), localDate(0));

console.log('Age counter tests passed');
