const test = require("node:test");
const assert = require("node:assert/strict");
const age = require("../farm-age.js");

test("calcule jours et semaines depuis la date d’éclosion", () => {
  assert.deepEqual(age.ageOn("2026-12-01", "2026-12-03"), {status:"ok",days:2,weeks:0,remainderDays:2});
  assert.equal(age.format(age.ageOn("2026-11-01","2026-12-03")), "32 j · 4 sem. + 4 j");
});
test("refuse dates impossibles, manquantes et futures", () => {
  assert.equal(age.ageOn("2026-02-30","2026-03-01").status,"invalid");
  assert.equal(age.ageOn("","2026-03-01").status,"invalid");
  assert.equal(age.ageOn("2026-12-04","2026-12-03").status,"future");
});
test("ne décale pas les dates calendrier locales", () => {
  assert.equal(age.localToday(new Date(2026,11,3,0,5)), "2026-12-03");
});
