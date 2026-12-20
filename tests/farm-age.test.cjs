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
\ntest("migre hatchDate vers birthDate sans déduire depuis date d’arrivée", () => {\n  const input = { lots: [{ id: "a", date: "2026-01-02", hatchDate: "2026-01-01" }, { id: "b", date: "2026-01-02" }] };\n  const migrated = age.migrateData(input);\n  assert.equal(migrated.lots[0].birthDate, "2026-01-01");\n  assert.equal(migrated.lots[1].birthDate, undefined);\n  assert.equal(migrated.schemaVersion, 2);\n  assert.equal(age.migrateData(migrated).lots[0].birthDate, "2026-01-01");\n});\ntest("actualise le jour civil local sans parser YYYY-MM-DD en UTC", () => {\n  assert.equal(age.localToday(new Date(2026, 11, 20, 0, 1)), "2026-12-20");\n});\n