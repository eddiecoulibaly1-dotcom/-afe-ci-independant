"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const age = require("../farm-age.js");

test("calcul exact en jours et semaines + jours", () => {
  assert.deepEqual(age.calculateAge("2026-12-13", "2026-12-20"), {
    status: "ok", days: 7, weeks: 1, remainingDays: 0,
    label: "7 jour(s) · 1 semaine(s) + 0 jour(s)"
  });
});
test("date du jour, date invalide et date future", () => {
  assert.equal(age.calculateAge("2026-12-20", "2026-12-20").days, 0);
  assert.equal(age.calculateAge("2026-02-30", "2026-03-01").status, "missing_or_invalid");
  assert.equal(age.calculateAge("2026-12-21", "2026-12-20").status, "future");
});
test("migration additive conserve arrivée, âge historique et champs inconnus", () => {
  const migrated = age.migrateFarmData({ lots: [{ id: "l1", date: "2026-12-01", age: 4, current: 18 }], custom: "keep" });
  assert.equal(migrated.lots[0].hatchDate, "");
  assert.equal(migrated.lots[0].date, "2026-12-01");
  assert.equal(migrated.lots[0].age, 4);
  assert.equal(migrated.lots[0].current, 18);
  assert.equal(migrated.custom, "keep");
  assert.equal(migrated.schemaVersion, 2);
});
