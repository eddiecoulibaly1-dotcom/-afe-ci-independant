const test = require("node:test");
const assert = require("node:assert/strict");
const age = require("../farm-age.js");

test("calcule l’âge exact en jours et semaines + jours", () => {
  assert.deepEqual(age.ageOn("2026-12-01", "2026-12-03"), {status:"ok",days:2,weeks:0,remainderDays:2});
  assert.equal(age.format(age.ageOn("2026-11-01", "2026-12-03")), "32 j · 4 sem. + 4 j");
  assert.deepEqual(age.ageOn("2024-02-28", "2024-03-01"), {status:"ok",days:2,weeks:0,remainderDays:2});
});

test("valide strictement les dates calendrier et refuse les dates futures", () => {
  for (const invalid of ["", "2026-02-30", "2026-13-01", "2026-2-01", null]) {
    assert.equal(age.ageOn(invalid, "2026-03-01").status, "invalid");
  }
  assert.equal(age.ageOn("2026-12-04", "2026-12-03").status, "future");
});

test("conserve le jour civil local à minuit et ne dépend pas du fuseau UTC", () => {
  assert.equal(age.localToday(new Date(2026, 11, 3, 0, 5)), "2026-12-03");
  assert.equal(age.localToday(new Date(2026, 11, 2, 23, 59)), "2026-12-02");
  assert.equal(age.ageOn("2026-12-02", "2026-12-03").days, 1);
});
