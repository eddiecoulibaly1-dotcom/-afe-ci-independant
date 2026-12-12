"use strict";
const assert = require("node:assert/strict");
const core = require("./ferme-core.js");

const fromLegacy = core.migrateFarmData({schemaVersion:3, lots:[{id:"legacy", hatchDate:"2026-01-01", date:"2026-01-05"}]}, {lots:[]});
assert.equal(fromLegacy.schemaVersion, 6);
assert.equal(fromLegacy.lots[0].birthDate, "2026-01-01");
assert.equal(fromLegacy.lots[0].hatchDate, "2026-01-01");
assert.equal(fromLegacy.lots[0].date, "2026-01-05");
const fromCurrent = core.migrateFarmData({schemaVersion:5, lots:[{id:"current", birthDate:"2026-02-01"}]}, {lots:[]});
assert.equal(fromCurrent.lots[0].birthDate, "2026-02-01");
assert.equal(fromCurrent.lots[0].hatchDate, "2026-02-01");
const missing = core.migrateFarmData({schemaVersion:3, lots:[{id:"unknown", date:"2026-01-01"}]}, {lots:[]});
assert.equal(missing.lots[0].birthDate, "");
assert.equal(missing.lots[0].hatchDate, "");
const again = core.migrateFarmData(fromLegacy, {lots:[]});
assert.deepEqual(again.lots, fromLegacy.lots);
assert.equal(core.calculateAge("2026-01-01", "2026-01-12").days, 11);
assert.equal(core.calculateAge("2026-01-13", "2026-01-12").status, "future");
assert.equal(core.calculateAge("2026-02-30", "2026-03-01").status, "invalid");

assert.equal(core.calculateAge("2024-02-28", "2024-03-01").days, 2);
const exactWeeks = core.calculateAge("2026-01-01", "2026-01-15");
assert.deepEqual(
  { status: exactWeeks.status, days: exactWeeks.days, weeks: exactWeeks.weeks, remainingDays: exactWeeks.remainingDays },
  { status: "valid", days: 14, weeks: 2, remainingDays: 0 }
);
assert.equal(core.calculateAge("2026-01-01", "invalid").status, "invalid_reference_date");
const leapAge = core.calculateAgeDetailed("2024-02-29", "2025-02-28");
assert.equal(leapAge.status, "valid");
assert.equal(leapAge.years, 1);
const conflicting = core.migrateFarmData({
  schemaVersion: 5,
  lots: [{ id: "both", birthDate: "2026-02-01", hatchDate: "2026-01-31", date: "2026-01-05" }]
}, { lots: [] });
assert.equal(conflicting.lots[0].birthDate, "2026-02-01");
assert.equal(conflicting.lots[0].hatchDate, "2026-01-31");
assert.equal(conflicting.lots[0].date, "2026-01-05");
assert.throws(
  () => core.migrateFarmData({ schemaVersion: 99, lots: [] }, { lots: [] }),
  /BACKUP_VERSION_NOT_SUPPORTED/
);
process.stdout.write("Ferme core compatibility tests: PASS\\n");
