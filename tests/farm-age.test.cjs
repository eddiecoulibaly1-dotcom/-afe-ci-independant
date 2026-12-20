"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const age = require("../farm-age.js");

test("calculates days and weeks plus remaining days", () => {
  assert.deepEqual(
    (({ status, days, weeks, remainingDays }) => ({ status, days, weeks, remainingDays }))(age.calculateAge("2026-12-01", "2026-12-20")),
    { status: "ok", days: 19, weeks: 2, remainingDays: 5 }
  );
});

test("accepts a valid leap day and rejects impossible dates", () => {
  assert.equal(age.calculateAge("2024-02-29", "2024-03-01").days, 1);
  assert.equal(age.calculateAge("2023-02-29", "2023-03-01").status, "missing_or_invalid");
  assert.equal(age.calculateAge("2026-02-30", "2026-03-01").status, "missing_or_invalid");
});

test("rejects future hatch dates and missing legacy dates", () => {
  assert.equal(age.calculateAge("2026-12-21", "2026-12-20").status, "future");
  assert.equal(age.calculateAge("", "2026-12-20").status, "missing_or_invalid");
});

test("handles years 0001–0099 without the JavaScript 1900 offset", () => {
  assert.equal(age.calculateAge("0099-01-01", "0099-01-08").days, 7);
  assert.equal(age.parseLocalDate("0001-01-01").year, 1);
});

test("migration is additive, idempotent and does not infer hatch date from arrival", () => {
  const legacy = { custom: "keep", lots: [{ id: "old", date: "2026-01-01", age: 12 }] };
  const once = age.migrateFarmData(legacy);
  const twice = age.migrateFarmData(once);
  assert.equal(once.lots[0].date, "2026-01-01");
  assert.equal(once.lots[0].hatchDate, "");
  assert.equal(once.lots[0].age, 12);
  assert.equal(once.custom, "keep");
  assert.deepEqual(twice, once);
});

test("JSON import normalization keeps historical custom fields", () => {
  const restored = age.normalizeImportedFarmData(JSON.parse(JSON.stringify({
    schemaVersion: 1, lots: [{ id: "legacy", date: "2025-05-10", note: "archive" }]
  })));
  assert.equal(restored.schemaVersion, 2);
  assert.equal(restored.lots[0].hatchDate, "");
  assert.equal(restored.lots[0].note, "archive");
});
