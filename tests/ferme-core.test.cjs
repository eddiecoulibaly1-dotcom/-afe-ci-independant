const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../ferme-core.js");

test("calculates exact age in days and weeks plus remaining days", () => {
  assert.deepEqual(core.calculateAge("2026-01-01", "2026-01-10"), { status: "valid", days: 9, weeks: 1, remainingDays: 2 });
  assert.deepEqual(core.calculateAge("2026-12-02", "2026-12-02"), { status: "valid", days: 0, weeks: 0, remainingDays: 0 });
});
test("shifts date keys by calendar days for the seven-day egg window", () => {
  assert.equal(core.addDaysToDateKey("2026-12-02", -6), "2026-11-26");
  assert.equal(core.addDaysToDateKey("2027-01-01", -1), "2026-12-31");
  assert.equal(core.addDaysToDateKey("2026-03-30", -2), "2026-03-28");
  assert.equal(core.addDaysToDateKey("invalid", -1), "");
  assert.equal(core.addDaysToDateKey("2026-12-02", 1.5), "");
});
test("recalculates age when the reference date changes", () => {
  assert.equal(core.calculateAge("2026-12-01", "2026-12-02").days, 1);
  assert.equal(core.calculateAge("2026-12-01", "2026-12-03").days, 2);
});
test("does not infer age for missing, invalid, or future hatch dates", () => {
  assert.equal(core.calculateAge("", "2026-12-02").status, "missing");
  assert.equal(core.calculateAge("2026-02-30", "2026-12-02").status, "invalid");
  assert.equal(core.calculateAge("02/12/2026", "2026-12-02").status, "invalid");
  assert.equal(core.calculateAge("2026-12-03", "2026-12-02").status, "future");
  assert.equal(core.calculateAge("2026-12-01", "not-a-date").status, "invalid_reference_date");
});
test("validates leap days and computes calendar days independently of DST", () => {
  assert.equal(core.parseDateKey("2024-02-29").dayNumber + 1, core.parseDateKey("2024-03-01").dayNumber);
  assert.equal(core.parseDateKey("2025-02-29"), null);
  assert.equal(core.calculateAge("2026-03-28", "2026-03-30").days, 2);
});
test("uses the browser local calendar date, not the UTC date", () => {
  assert.equal(core.localDateKey(new Date(2026, 11, 2, 23, 59, 59)), "2026-12-02");
  assert.equal(core.localDateKey(new Date("invalid")), "");
});
test("versioned migration preserves legacy data and never guesses hatch date", () => {
  const legacy = {
    products: [{ id: "p1", name: "Pintade" }], orders: [{ id: "o1", total: 7500 }],
    lots: [{ id: "l1", name: "Lot historique", date: "2026-10-01", age: 12, current: 8, initial: 10 }],
    feeds: [{ id: "f1", name: "Démarrage", qty: 20 }], health: [{ id: "h1", type: "Observation" }],
    finance: [{ id: "m1", amount: 1000 }], consumptions: [{ id: "c1", qty: 1 }], eggs: [{ id: "e1", qty: 5 }]
  };
  const migrated = core.migrateFarmData(legacy, { products: [], orders: [], lots: [], feeds: [], health: [], finance: [], consumptions: [], eggs: [] });
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.lots[0].birthDate, "");
  assert.equal(migrated.lots[0].date, "2026-10-01");
  assert.equal(migrated.lots[0].age, 12);
  assert.deepEqual(migrated.orders, legacy.orders);
  assert.deepEqual(migrated.eggs, legacy.eggs);
  assert.equal(migrated.feeds[0].feedType, "Non précisé");
});
test("migration preserves real hatch date and unknown extension fields", () => {
  const migrated = core.migrateFarmData({ schemaVersion: 2, lots: [{ id: "l2", birthDate: "2026-11-01", customField: "keep-me" }] });
  assert.equal(migrated.lots[0].birthDate, "2026-11-01");
  assert.equal(migrated.lots[0].customField, "keep-me");
});
test("exported v2 backup can be imported and legacy backups remain supported", () => {
  const oldBackup = { products: [{ id: "p1" }], orders: [], lots: [{ id: "l1", date: "2026-01-01" }] };
  const exported = core.prepareFarmBackup(oldBackup, "2026-12-02T12:00:00.000Z");
  assert.equal(exported.schemaVersion, 2);
  assert.equal(exported.exportedAt, "2026-12-02T12:00:00.000Z");
  const restored = core.migrateFarmData(exported);
  assert.equal(restored.lots[0].birthDate, "");
  assert.deepEqual(restored.products, oldBackup.products);
  assert.throws(() => core.migrateFarmData({ schemaVersion: 99 }), /BACKUP_VERSION_NOT_SUPPORTED/);
});
test("feed consumption cannot create negative stock", () => {
  const feed = { qty: 10 };
  assert.equal(core.applyFeedConsumption(feed, 2.35), 7.65);
  assert.throws(() => core.applyFeedConsumption(feed, 8), /INSUFFICIENT_STOCK/);
  assert.throws(() => core.applyFeedConsumption(feed, 0), /INVALID_CONSUMPTION/);
  assert.equal(feed.qty, 7.65);
});
test("mortality cannot exceed current lot headcount", () => {
  const lot = { current: 12 };
  assert.equal(core.applyMortalityToLot(lot, 3), 9);
  assert.throws(() => core.applyMortalityToLot(lot, 10), /MORTALITY_EXCEEDS_AVAILABLE/);
  assert.throws(() => core.applyMortalityToLot(lot, 1.5), /INVALID_MORTALITY_COUNT/);
  assert.equal(lot.current, 9);
});
test("inline application JavaScript remains syntactically valid", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1);
  for (const match of scripts) assert.doesNotThrow(() => new Function(match[1]));
});


test("egg collection uses local calendar windows and validates whole non-negative quantities", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /addDaysToDateKey\(td,-6\)/);
  assert.match(html, /Number\.isSafeInteger\(qty\)/);
  assert.match(html, /calculateAge\(v\.date,today\(\)\)\.status==='future'/);
  assert.match(html, /data-egg-action="remove"/);
});

test("dynamic farm lists use escaped data attributes instead of inline event handlers", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function render(){");
  const end = html.indexOf("\nfunction editProduct", start);
  assert.ok(start >= 0 && end > start);
  const render = html.slice(start, end);
  assert.doesNotMatch(render, /onclick=/);
  assert.match(render, /data-product-id=/);
  assert.match(render, /data-order-id=/);
  assert.match(render, /data-feed-id=/);
  assert.match(render, /data-finance-id=/);
  assert.match(render, /Historique protégé/);
});

test("dynamic dialogs escape titles, associate labels and restore keyboard focus", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /aria-modal="true"/);
  assert.match(html, /<h3 id="dialogTitle">\\$\\{esc\(title\)\\}<\\/h3>/);
  assert.match(html, /<label for="\\$\\{esc\(name\)\\}">\\$\\{esc\(label\)\\}<\\/label>/);
  assert.match(html, /const first=box\.querySelector\('input,select,textarea'\)/);
  assert.match(html, /opener\.focus\(\)/);
});
