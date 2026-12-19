const test = require("node:test");
const assert = require("node:assert/strict");
const { migrate } = require("../farm-migration.js");

const defaults = { products: [], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] };

test("migration additive preserves existing records and adds unknown hatch date", () => {
  const legacy = { products: [{ id: "p1" }], lots: [{ id: "l1", date: "2026-11-01", age: 14, current: 8 }], orders: [{ id: "o1" }] };
  const migrated = migrate(legacy, defaults);
  assert.equal(migrated.schemaVersion, 2);
  assert.deepEqual(migrated.products, legacy.products);
  assert.deepEqual(migrated.orders, legacy.orders);
  assert.equal(migrated.lots[0].hatchDate, "");
  assert.equal(migrated.lots[0].date, "2026-11-01");
  assert.equal(migrated.lots[0].age, 14);
});

test("migration preserves an explicitly supplied hatch date and unknown fields", () => {
  const migrated = migrate({ schemaVersion: 1, custom: "keep", lots: [{ id: "l2", hatchDate: "2026-12-01" }] }, defaults);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.custom, "keep");
  assert.equal(migrated.lots[0].hatchDate, "2026-12-01");
});

test("migration repairs missing collections without deleting data", () => {
  const migrated = migrate({ products: [{ id: "p2" }], feeds: [{ id: "f1", qty: 12 }] }, defaults);
  assert.deepEqual(migrated.products, [{ id: "p2" }]);
  assert.equal(migrated.feeds[0].feedType, "Non précisé");
  assert.deepEqual(migrated.eggs, []);
});
