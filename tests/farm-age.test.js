"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const age = require("../farm-age.js");

test("calcule jours et semaines + jours sans décalage UTC", () => {
  assert.deepEqual(age.calculateAge("2026-12-01", "2026-12-20"), {
    status: "ok", days: 19, weeks: 2, remainingDays: 5,
    label: "19 jour(s) · 2 semaine(s) + 5 jour(s)"
  });
});
test("accepte une éclosion le jour même", () => {
  assert.equal(age.calculateAge("2026-12-20", "2026-12-20").days, 0);
});
test("rejette les dates calendaires impossibles et futures", () => {
  assert.equal(age.calculateAge("2026-02-30", "2026-03-01").status, "missing_or_invalid");
  assert.equal(age.calculateAge("2026-12-21", "2026-12-20").status, "future");
});
test("refuse les formats ambigus et les dates de référence invalides", () => {
  assert.equal(age.calculateAge("20/12/2026", "2026-12-20").status, "missing_or_invalid");
  assert.equal(age.calculateAge("2026-12-01", "not-a-date").status, "invalid_today");
});
test("le calcul suit le changement de date", () => {
  assert.equal(age.calculateAge("2026-12-19", "2026-12-20").days, 1);
  assert.equal(age.calculateAge("2026-12-19", "2026-12-21").days, 2);
});
test("migration additive: aucune date d'arrivée n'est convertie en éclosion", () => {
  const old = { products: [{ id: "p1" }], lots: [{ id: "l1", date: "2026-01-01", age: 4 }], custom: "keep" };
  const migrated = age.migrateFarmData(old);
  assert.equal(migrated.lots[0].hatchDate, "");
  assert.equal(migrated.lots[0].date, "2026-01-01");
  assert.equal(migrated.lots[0].age, 4);
  assert.equal(migrated.custom, "keep");
  assert.equal(migrated.schemaVersion, age.DATA_VERSION);
});
test("import JSON ancien rétrocompatible et idempotent", () => {
  const imported = age.normalizeImportedFarmData({ lots: [{ id: "old" }], eggs: [] });
  assert.equal(age.normalizeImportedFarmData(imported).lots[0].hatchDate, "");
  assert.deepEqual(imported.eggs, []);
});
