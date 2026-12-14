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
  assert.equal(migrated.schemaVersion, 6);
  assert.equal(migrated.lots[0].birthDate, "");
  assert.equal(migrated.lots[0].date, "2026-10-01");
  assert.equal(migrated.lots[0].age, 12);
  assert.equal(migrated.orders[0].id, legacy.orders[0].id);
  assert.equal(migrated.orders[0].productId, "");
  assert.equal(migrated.eggs[0].qty, legacy.eggs[0].qty);
  assert.equal(migrated.eggs[0].lotId, "");
  assert.equal(migrated.health[0].type, legacy.health[0].type);
  assert.equal(migrated.health[0].lotId, "");
  assert.equal(migrated.feeds[0].feedType, "Non précisé");
});
test("migration preserves real hatch date and unknown extension fields", () => {
  const migrated = core.migrateFarmData({ schemaVersion: 2, lots: [{ id: "l2", birthDate: "2026-11-01", customField: "keep-me" }] });
  assert.equal(migrated.lots[0].birthDate, "2026-11-01");
  assert.equal(migrated.lots[0].customField, "keep-me");
});
test("exported schema v5 backup remains backward-compatible with legacy backups", () => {
  const oldBackup = { products: [{ id: "p1" }], orders: [], lots: [{ id: "l1", date: "2026-01-01" }] };
  const exported = core.prepareFarmBackup(oldBackup, "2026-12-02T12:00:00.000Z");
  assert.equal(exported.schemaVersion, 6);
  assert.equal(exported.exportedAt, "2026-12-02T12:00:00.000Z");
  const restored = core.migrateFarmData(exported);
  assert.equal(restored.lots[0].birthDate, "");
  assert.deepEqual(restored.products, oldBackup.products);
  assert.throws(() => core.migrateFarmData({ schemaVersion: 99 }), /BACKUP_VERSION_NOT_SUPPORTED/);
});
test("v2 local data migrates additively to stable product and lot identities", () => {
  const legacy = {
    schemaVersion: 2,
    orders: [{ id: "o1", product: "Poulet", customOrderField: "keep" }],
    eggs: [{ id: "e1", lot: "Lot A", customEggField: 7 }],
    health: [{ id: "h1", lot: "Lot A", type: "Mortalité", customHealthField: true }]
  };
  const migrated = core.migrateFarmData(legacy);
  assert.equal(migrated.schemaVersion, 6);
  assert.equal(migrated.orders[0].productId, "");
  assert.equal(migrated.orders[0].customOrderField, "keep");
  assert.equal(migrated.eggs[0].lotId, "");
  assert.equal(migrated.eggs[0].customEggField, 7);
  assert.equal(migrated.health[0].lotId, "");
  assert.equal(migrated.health[0].customHealthField, true);
});

test("egg collection validation rejects invalid, future and fractional entries", () => {
  assert.deepEqual(core.validateEggCollection("2026-12-02", 6, "2026-12-02"), {
    status: "valid", date: "2026-12-02", quantity: 6
  });
  assert.equal(core.validateEggCollection("2026-12-02", 0, "2026-12-02").status, "valid");
  assert.equal(core.validateEggCollection("2026-02-30", 1, "2026-12-02").status, "invalid_date");
  assert.equal(core.validateEggCollection("2026-12-03", 1, "2026-12-02").status, "future_date");
  assert.equal(core.validateEggCollection("2026-12-02", 1.5, "2026-12-02").status, "invalid_quantity");
  assert.equal(core.validateEggCollection("2026-12-02", -1, "2026-12-02").status, "invalid_quantity");
  assert.equal(core.validateEggCollection("2026-12-02", "", "2026-12-02").status, "invalid_quantity");
  assert.equal(core.validateEggCollection("2026-12-02", 1, "invalid").status, "invalid_reference_date");
});
test("health events reject invalid, future and non-whole counts before recording", () => {
  assert.deepEqual(core.validateHealthEvent("Vaccination", "2026-12-02", 4, "2026-12-02"), {
    status: "valid", date: "2026-12-02", count: 4
  });
  assert.equal(core.validateHealthEvent("Observation", "2026-02-30", 1, "2026-12-02").status, "invalid_date");
  assert.equal(core.validateHealthEvent("Maladie / symptômes", "2026-12-03", 1, "2026-12-02").status, "future_date");
  assert.equal(core.validateHealthEvent("Observation", "2026-12-02", 1.5, "2026-12-02").status, "invalid_count");
  assert.equal(core.validateHealthEvent("Observation", "2026-12-02", -1, "2026-12-02").status, "invalid_count");
  assert.equal(core.validateHealthEvent("Observation", "2026-12-02", "", "2026-12-02").status, "invalid_count");
  assert.equal(core.validateHealthEvent("Mortalité", "2026-12-02", 0, "2026-12-02").status, "invalid_count");
  assert.equal(core.validateHealthEvent("", "2026-12-02", 1, "2026-12-02").status, "invalid_type");
});

test("schema migration rejects malformed and future schema versions instead of guessing", () => {
  assert.throws(() => core.migrateFarmData({ schemaVersion: "not-a-version" }), /BACKUP_VERSION_INVALID/);
  assert.throws(() => core.migrateFarmData({ schemaVersion: 3.5 }), /BACKUP_VERSION_INVALID/);
  assert.throws(() => core.migrateFarmData({ schemaVersion: 0 }), /BACKUP_VERSION_INVALID/);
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
test("health entry point validates date and count before mortality or event writes", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function addHealth()");
  const end = html.indexOf("function addFinance()", start);
  assert.ok(start >= 0 && end > start);
  const health = html.slice(start, end);
  assert.match(health, /validateHealthEvent\(eventType,v\.date,v\.count,today\(\)\)/);
  assert.ok(health.indexOf("validateHealthEvent") < health.indexOf("applyMortalityToLot"));
  assert.ok(health.indexOf("validateHealthEvent") < health.indexOf("db.health.unshift"));
});

test("unsupported or corrupt local data blocks overwrite until explicit restore/reset", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /storageWriteBlocked=false/);
  assert.match(html, /function save\(\)\{if\(storageWriteBlocked\)/);
  assert.match(html, /storageWriteBlocked=true/);
  assert.match(html, /storageWriteBlocked=false;storageBlockReason='';db=restored/);
  assert.match(html, /function ask\(title,fields,fn\)\{if\(storageWriteBlocked\)/);
  assert.match(html, /localStorage\.getItem\(KEY\)/);
  assert.match(html, /afe-ci-sauvegarde-brute-/);
});

test("offline service worker caches only same-origin GET shell assets and provides navigation fallback", () => {
  const worker = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(worker, /request\.method !== "GET"/);
  assert.match(worker, /url\.origin !== self\.location\.origin/);
  assert.match(worker, /caches\.match\(FALLBACK_URL\)/);
  assert.match(worker, /index\.html/);
  assert.match(html, /navigator\.serviceWorker\.register\('\.\/sw\.js'/);
});

test("inline application JavaScript remains syntactically valid", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1);
  for (const match of scripts) assert.doesNotThrow(() => new Function(match[1]));
});


test("both egg entry points share strict local-date and whole-quantity validation", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const dialogStart = html.indexOf("function addEgg()");
  const dialogEnd = html.indexOf("function renderEggs()", dialogStart);
  const formStart = html.indexOf("document.getElementById('eggForm').onsubmit");
  const formEnd = html.indexOf("function exportData()", formStart);
  assert.ok(dialogStart >= 0 && dialogEnd > dialogStart);
  assert.ok(formStart >= 0 && formEnd > formStart);
  assert.ok(html.includes("addDaysToDateKey(td,-6)"));
  assert.match(html.slice(dialogStart, dialogEnd), /validateEggCollection/);
  assert.match(html.slice(formStart, formEnd), /validateEggCollection/);
  assert.ok(html.includes("document.getElementById('eDate').max=today()"));
  assert.match(html, /data-egg-action="remove"/);
});

test("mortality and egg collection resolve lots by stable id, preserving display-name snapshots", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const healthStart = html.indexOf("function addHealth()");
  const healthEnd = html.indexOf("function addFinance()", healthStart);
  const eggStart = html.indexOf("function addEgg()");
  const eggEnd = html.indexOf("function renderEggs()", eggStart);
  const eggFormStart = html.indexOf("document.getElementById('eggForm').onsubmit");
  const eggFormEnd = html.indexOf("function exportData()", eggFormStart);
  assert.ok(healthStart >= 0 && healthEnd > healthStart);
  assert.ok(eggStart >= 0 && eggEnd > eggStart);
  assert.ok(eggFormStart >= 0 && eggFormEnd > eggFormStart);
  const health = html.slice(healthStart, healthEnd);
  const eggDialog = html.slice(eggStart, eggEnd);
  const eggForm = html.slice(eggFormStart, eggFormEnd);
  assert.ok(health.includes("lotSelect('lotId','Lot concerné (facultatif)'"));
  assert.ok(health.includes("db.lots.find(l=>l.id===v.lotId)"));
  assert.ok(health.includes("lotId:lot?lot.id:''"));
  assert.ok(!health.includes("db.lots.find(l=>l.name===v.lot)"));
  assert.ok(eggDialog.includes("lotSelect('lotId','Lot')"));
  assert.ok(eggDialog.includes("lotId:lot?lot.id:''"));
  assert.ok(eggForm.includes("db.lots.find(l=>l.id===document.getElementById('eLot').value)"));
  assert.ok(eggForm.includes("lotId:lot?lot.id:''"));
  assert.ok(html.includes("option value=\"'+esc(l.id)+'\""));
});

test("farm workflow avoids duplicate push and pull-request runs on the feature branch", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "afe-ci-ferme-boutique.yml"), "utf8");
  const pushStart = workflow.indexOf("  push:");
  const pullRequestStart = workflow.indexOf("  pull_request:");
  assert.ok(pushStart >= 0 && pullRequestStart > pushStart);
  const pushBlock = workflow.slice(pushStart, pullRequestStart);
  const pullRequestBlock = workflow.slice(pullRequestStart);
  assert.ok(pushBlock.includes("- main"));
  assert.ok(!pushBlock.includes("ferme/hatch-date-age-v1"));
  assert.ok(pullRequestBlock.includes("- main"));
});

test("delivering an order deducts stock exactly once", () => {
  const order = { id: "o-1", customer: "Client", qty: 3, total: 12000, status: "Prête", paymentStatus: "À vérifier" };
  const product = { id: "p-1", stock: 5 };
  const finance = [];
  const result = core.applyOrderTransition(order, product, finance, "Livrée", "À vérifier", "2026-12-02", () => "f-1");
  assert.deepEqual(result, { stockDeducted: true, revenueRecorded: false, refundRecorded: false });
  assert.equal(product.stock, 2);
  assert.equal(order.stockDeductedQty, 3);
  const again = core.applyOrderTransition(order, product, finance, "Livrée", "À vérifier", "2026-12-02", () => "f-2");
  assert.equal(again.stockDeducted, false);
  assert.equal(product.stock, 2);
});

test("insufficient stock rejects delivery without changing order, product or finance", () => {
  const order = { id: "o-2", qty: 4, total: 9000, status: "Prête", paymentStatus: "À vérifier" };
  const product = { stock: 2 };
  const finance = [];
  assert.throws(() => core.applyOrderTransition(order, product, finance, "Livrée", "À vérifier", "2026-12-02", () => "f"), /INSUFFICIENT_STOCK/);
  assert.equal(product.stock, 2);
  assert.equal(order.status, "Prête");
  assert.equal(finance.length, 0);
});

test("payment records one revenue entry and refund records one expense entry", () => {
  const order = { id: "o-3", customer: "Client", qty: 1, total: 7500, status: "Livrée", paymentStatus: "À vérifier", stockDeductedAt: "2026-12-01" };
  const finance = [];
  let idCounter = 0;
  const makeId = () => "f-" + (++idCounter);
  const paid = core.applyOrderTransition(order, null, finance, "Livrée", "Payé", "2026-12-02", makeId);
  assert.equal(paid.revenueRecorded, true);
  assert.equal(finance[0].type, "Recette");
  assert.equal(finance[0].category, "Vente boutique");
  assert.equal(finance[0].amount, 7500);
  core.applyOrderTransition(order, null, finance, "Livrée", "Payé", "2026-12-02", makeId);
  assert.equal(finance.filter(x => x.type === "Recette").length, 1);
  const refunded = core.applyOrderTransition(order, null, finance, "Livrée", "Remboursé", "2026-12-02", makeId);
  assert.equal(refunded.refundRecorded, true);
  assert.equal(finance.filter(x => x.type === "Dépense").length, 1);
  core.applyOrderTransition(order, null, finance, "Livrée", "Remboursé", "2026-12-02", makeId);
  assert.equal(finance.filter(x => x.type === "Dépense").length, 1);
});

test("order transitions preserve terminal states and require recorded payment before refund", () => {
  const delivered = { id: "o-4", qty: 1, total: 1000, status: "Livrée", paymentStatus: "À vérifier" };
  assert.throws(() => core.applyOrderTransition(delivered, null, [], "Annulée", "À vérifier", "2026-12-02", () => "f"), /DELIVERED_ORDER_IS_FINAL/);
  const legacyPaid = { id: "o-5", qty: 1, total: 1000, status: "Reçue", paymentStatus: "Payé" };
  assert.throws(() => core.applyOrderTransition(legacyPaid, null, [], "Reçue", "Remboursé", "2026-12-02", () => "f"), /REFUND_REQUIRES_RECORDED_PAYMENT/);
  const unpaid = { id: "o-6", qty: 1, total: 1000, status: "Prête", paymentStatus: "À vérifier" };
  assert.throws(() => core.applyOrderTransition(unpaid, null, [], "Annulée", "Payé", "2026-12-02", () => "f"), /CANCELLED_ORDER_CANNOT_BE_PAID/);
});

test("critical stock and flock mutations roll back in-memory state when persistence fails", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /function snapshotFarmState\(\)\{return JSON\.stringify\(db\)\}/);
  assert.match(html, /function persistFarmMutation\(snapshot\)\{if\(save\(\)\)return true;db=JSON\.parse\(snapshot\);render\(\);return false\}/);
  assert.match(html, /function addHealth\(\)[\s\S]*?const snapshot=snapshotFarmState\(\)[\s\S]*?return persistFarmMutation\(snapshot\)/);
  assert.match(html, /function updateOrder\(i\)[\s\S]*?const snapshot=snapshotFarmState\(\)[\s\S]*?persistFarmMutation\(snapshot\)/);
  assert.match(html, /consume'\)\.onsubmit=e=>\{e\.preventDefault\(\);const snapshot=snapshotFarmState\(\)/);
  assert.match(html, /eggForm'\)\.onsubmit=e=>\{e\.preventDefault\(\);const snapshot=snapshotFarmState\(\)/);
});

test("mobile controls have touch-sized targets, keyboard focus and compact narrow-screen layout", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /min-height:44px/);
  assert.match(html, /:focus-visible\{outline:3px solid/);
  assert.match(html, /@media\(max-width:420px\)/);
  assert.match(html, /prefers-reduced-motion:reduce/);
  assert.match(html, /scroll-snap-type:x proximity/);
});

test("new orders retain product ids and order edits preserve current select values", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("product:p.name,productId:p.id"));
  assert.ok(html.includes("o.status||'Reçue'"));
  assert.ok(html.includes("o.paymentStatus||'À vérifier'"));
  assert.ok(html.includes("AfeCiFarmCore.applyOrderTransition"));
  assert.ok(html.includes("'Remboursement client'"));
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
  assert.ok(html.includes('<h3 id="dialogTitle">${esc(title)}</h3>'));
  assert.ok(html.includes('<label for="${esc(name)}">${esc(label)}</label>'));
  assert.match(html, /const first=box\.querySelector\('input,select,textarea'\)/);
  assert.match(html, /opener\.focus\(\)/);
});

test("calculates exact calendar age in years, months and remaining days", () => {
  assert.deepEqual(core.calculateAgeDetailed("2025-01-15", "2026-12-02"), {
    status: "valid", days: 686, weeks: 98, remainingDays: 0,
    years: 1, months: 10, daysRemainder: 17
  });
  assert.deepEqual(core.calculateAgeDetailed("2026-12-02", "2026-12-02"), {
    status: "valid", days: 0, weeks: 0, remainingDays: 0,
    years: 0, months: 0, daysRemainder: 0
  });
});
test("calendar age handles month ends and leap-day anniversaries without inventing days", () => {
  const monthEnd = core.calculateAgeDetailed("2026-01-31", "2026-02-28");
  assert.equal(monthEnd.years, 0);
  assert.equal(monthEnd.months, 1);
  assert.equal(monthEnd.daysRemainder, 0);
  assert.equal(monthEnd.days, 28);
  const leap = core.calculateAgeDetailed("2024-02-29", "2025-02-28");
  assert.equal(leap.years, 1);
  assert.equal(leap.months, 0);
  assert.equal(leap.daysRemainder, 0);
  assert.equal(leap.days, 365);
});
test("detailed age preserves missing, invalid and future hatch-date states", () => {
  assert.equal(core.calculateAgeDetailed("", "2026-12-02").status, "missing");
  assert.equal(core.calculateAgeDetailed("2026-02-30", "2026-12-02").status, "invalid");
  assert.equal(core.calculateAgeDetailed("2026-12-03", "2026-12-02").status, "future");
});
test("lot list and lot sheet display years, months and total elapsed days", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /calculateAgeDetailed\(lot\.birthDate,today\(\)\)/);
  assert.match(html, /jours au total/);
  assert.match(html, /Âge actuel : '\+esc\(ageText\)/);
  assert.match(html, /Âge calculé à la date locale du jour : '\+esc\(ageText\)/);
});

test("schema v5 initializes feed receipt history without discarding existing feed and consumption data", () => {
  const migrated = core.migrateFarmData({
    schemaVersion: 3,
    feeds: [{ id: "f1", name: "Croissance", qty: 500 }],
    consumptions: [{ id: "c1", feed: "Croissance", qty: 10, date: "2026-12-02" }]
  });
  assert.equal(migrated.schemaVersion, 6);
  assert.deepEqual(migrated.feedReceipts, []);
  assert.equal(migrated.feeds[0].qty, 500);
  assert.equal(migrated.consumptions[0].qty, 10);
});
test("validates feed receipts and converts bags into kilograms", () => {
  assert.deepEqual(core.validateFeedReceipt(10, 50), {
    status: "valid", sacks: 10, kgPerSack: 50, quantity: 500
  });
  assert.equal(core.validateFeedReceipt(0, 50).status, "invalid_quantity");
  assert.equal(core.validateFeedReceipt(1.5, 50).status, "invalid_quantity");
  assert.equal(core.validateFeedReceipt(10, 0).status, "invalid_quantity");
  assert.equal(core.validateFeedReceipt("", 50).status, "invalid_quantity");
});
test("forecasts 50 days of feed autonomy and a reorder three days before depletion", () => {
  const feed = { id: "f1", name: "Croissance", qty: 500 };
  const consumptions = [{ feedId: "f1", feed: "Croissance", qty: 10, date: "2026-12-02" }];
  const forecast = core.calculateFeedForecast(feed, consumptions, "2026-12-02", 3);
  assert.equal(forecast.status, "ok");
  assert.equal(forecast.dailyAverage, 10);
  assert.equal(forecast.daysRemaining, 50);
  assert.equal(forecast.depletionDate, "2027-01-20");
  assert.equal(forecast.orderDate, "2027-01-17");
  assert.equal(forecast.daysUntilOrder, 46);
});
test("forecast aggregates multiple daily entries and averages the last seven calendar days", () => {
  const feed = { id: "f1", name: "Démarrage", qty: 300 };
  const consumptions = [
    { feedId: "f1", qty: 8, date: "2026-12-01" },
    { feedId: "f1", qty: 2, date: "2026-12-01" },
    { feedId: "f1", qty: 10, date: "2026-12-02" },
    { feedId: "f1", qty: 999, date: "2026-11-20" },
    { feedId: "f2", qty: 999, date: "2026-12-02" }
  ];
  const forecast = core.calculateFeedForecast(feed, consumptions, "2026-12-02", 3);
  assert.equal(forecast.dailyAverage, 10);
  assert.equal(forecast.daysRemaining, 30);
  assert.equal(forecast.observedDays, 2);
});
test("forecast clearly reports missing consumption history and urgent low stock", () => {
  const feed = { id: "f1", name: "Finition", qty: 500 };
  assert.equal(core.calculateFeedForecast(feed, [], "2026-12-02").status, "no_consumption_data");
  const empty = core.calculateFeedForecast({ id: "f1", name: "Finition", qty: 0 }, [], "2026-12-02");
  assert.equal(empty.status, "empty");
  assert.equal(empty.daysRemaining, null);
});
test("feed receipt and consumption forms update stock, keep stable feed ids and show reorder dates", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /id="feedReceipt"/);
  assert.match(html, /validateFeedReceipt/);
  assert.match(html, /db\.feedReceipts\.unshift/);
  assert.match(html, /feed\.qty=Math\.round\(\(Number\(feed\.qty\|\|0\)\+validation\.quantity/);
  assert.match(html, /feedId:f\.id,feed:f\.name,feedType,building,qty:q,date/);
  assert.match(html, /calculateFeedForecast\(f,db\.consumptions,today\(\),3\)/);
  assert.match(html, /Commander au plus tard le/);
});

test("assigns starter, growth and layer feed according to flock purpose and age", () => {
  assert.equal(core.recommendedFeedType({ role: "poussins", birthDate: "2026-11-10" }, "2026-12-02").feedType, "Démarrage");
  assert.equal(core.recommendedFeedType({ role: "vente", birthDate: "2026-11-10" }, "2026-12-02").feedType, "Démarrage");
  assert.equal(core.recommendedFeedType({ role: "vente", birthDate: "2026-11-01" }, "2026-12-02").feedType, "Croissance");
  assert.equal(core.recommendedFeedType({ role: "vente", birthDate: "2026-11-02" }, "2026-12-02").feedType, "Démarrage");
  assert.equal(core.recommendedFeedType({ role: "reproducteurs" }, "2026-12-02").feedType, "Ponte");
  assert.equal(core.recommendedFeedType({ role: "vente", birthDate: "" }, "2026-12-02").feedType, "Croissance");
  assert.equal(core.recommendedFeedType({ role: "poussins", birthDate: "" }, "2026-12-02").feedType, "Démarrage");
});
test("finds the matching feed for each lot without substituting another category", () => {
  const feeds = [
    { id: "f1", feedType: "Démarrage" },
    { id: "f2", feedType: "Croissance" },
    { id: "f3", feedType: "Ponte 1" }
  ];
  assert.equal(core.findFeedForLot({ role: "poussins" }, feeds, "2026-12-02").feed.id, "f1");
  assert.equal(core.findFeedForLot({ role: "vente" }, feeds, "2026-12-02").feed.id, "f2");
  assert.equal(core.findFeedForLot({ role: "reproducteurs" }, feeds, "2026-12-02").feed.id, "f3");
  assert.equal(core.findFeedForLot({ role: "reproducteurs" }, feeds.slice(0, 2), "2026-12-02").feed, null);
});

test("feed receipt and consumption select a specific feed stock item, building and lot", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const category of ["Pré-démarrage", "Démarrage", "Croissance", "Ponte", "Finition"]) {
    assert.ok(html.includes(category), "missing feed category: " + category);
  }
  assert.match(html, /id="cBuilding"/);
  for (const building of ["A", "B", "C", "D", "E", "F", "G", "H"]) {
    assert.ok(html.includes('option value="' + building + '">Bâtiment ' + building + '</option>'));
  }
  assert.match(html, /db\.feeds\.map\(f=>/);
  assert.match(html, /db\.feeds\.find\(x=>x\.id===document\.getElementById\('rFeed'\)\.value\)/);
  assert.match(html, /db\.feeds\.find\(x=>x\.id===document\.getElementById\('cFeed'\)\.value\)/);
  assert.match(html, /feedId:f\.id,feed:f\.name,feedType,building,qty:q,date,lot:lot\?lot\.name:'',lotId:lot\?lot\.id:''/);
  assert.doesNotMatch(html, /findFeedStockByCategory\(feedType\)/);
});;
test("finance interface provides farm expense categories and sales with partial-payment tracking", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const category of [
    "Main-d’œuvre / manœuvres", "Santé animale / médicaments", "Vaccins et prophylaxie",
    "Alimentation / provende", "Mangeoires et abreuvoirs",
    "Conditionnement des œufs / alvéoles / cordes", "Entretien et réparations",
    "Eau et électricité", "Transport et livraison", "Achat d’animaux / poussins",
    "Litière et hygiène", "Désinfection et biosécurité", "Autres dépenses"
  ]) assert.ok(html.includes(category), "missing expense category: " + category);
  for (const id of ["saleForm", "saleProduct", "saleQty", "saleUnitPrice", "salePaid", "saleDate", "saleExpectedPaymentDate", "salesTotal", "receivables", "projectedReceipts", "projectedNet", "expenseBreakdown"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing finance control: " + id);
  }
  assert.match(html, /balanceDue:total-paid/);
  assert.match(html, /saleTotal:total/);
  assert.match(html, /expectedPaymentDate:expectedPaymentDate\|\|''/);
  assert.match(html, /expectedPaymentDate<date/);
  assert.match(html, /forecastCashflow\(db\.finance,db\.orders,30,today\(\)\)/);
  assert.match(html, /function updateSalePayment/);
  assert.match(html, /category:'Encaissement vente à crédit'/);
  assert.match(html, /Number\(f\.balanceDue\)\|\|0/);
  assert.match(html, /document\.getElementById\('financeBalance'\)\.textContent=cash\(inc-exp\)/);
  assert.match(html, /!Number\.isSafeInteger\(paid\).*paid>total/);
});

test("health register captures building, poultry type, application, vaccines and diseases", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const item of [
    "Bâtiment A", "Bâtiment H", "Poulet de chair", "Pintade",
    "Vaccination préventive", "Maladie / symptômes", "Newcastle — HB1 / Hitchner B1",
    "Newcastle — LaSota", "Gumboro (maladie de bursite infectieuse / IBD)",
    "Influenza aviaire (H5/H5N1 ou H9 — selon autorisation)",
    "Coccidiose", "Coryza infectieux", "Syndrome respiratoire / rhume",
    "Mycoplasmose", "Marek", "Pasteurellose / choléra aviaire",
    "Poux rouges / acariens", "nextDate", "symptoms"
  ]) assert.ok(html.includes(item), "missing health register item: " + item);
  assert.match(html, /applicationType:v\.applicationType/);
  assert.match(html, /building:v\.building\.replace/);
  assert.match(html, /vaccine:v\.vaccine/);
  assert.match(html, /disease:v\.disease/);
  assert.match(html, /h\.building\?'Bâtiment '/);
});

test("schema v5 initializes client contacts and commercial reminders without losing existing data", () => {
  const migrated = core.migrateFarmData({ schemaVersion: 4, orders: [{ id: "o1", customer: "Awa" }], lots: [{ id: "l1", birthDate: "2026-09-01" }] });
  assert.equal(migrated.schemaVersion, 6);
  assert.deepEqual(migrated.customers, []);
  assert.deepEqual(migrated.reminders, []);
  assert.equal(migrated.orders[0].customer, "Awa");
  assert.equal(migrated.lots[0].birthDate, "2026-09-01");
});
test("client directory, WhatsApp contact and lot-based reminder planning are available", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const token of ["id=\"clients\"", "Nom complet", "Téléphone / WhatsApp", "Ville / quartier", "Produits recherchés", "Écrire sur WhatsApp", "Planifier une relance", "data-reminder-done", "Contacté", "saleAgeDays", "leadDays", "readyDate", "contactDate"]) assert.ok(html.includes(token), "missing feature: " + token);
  assert.match(html, /db\.customers\.unshift/);
  assert.match(html, /db\.reminders\.unshift/);
  assert.match(html, /r\.status!=='Contacté'/);
});

test("commercial planning calculates the pintade prospecting date from the lot target age and lead time", () => {
  const hatchDate = "2026-09-01";
  const expectedReady = core.addDaysToDateKey(hatchDate, 100);
  const expectedContact = core.addDaysToDateKey(expectedReady, -15);
  assert.equal(expectedReady, "2026-12-10");
  assert.equal(expectedContact, "2026-11-25");
});
test("lot cards expose estimated commercial availability and editable target age", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /Âge cible de vente estimé \(jours\)/);
  assert.match(html, /Disponibilité commerciale estimée/);
  assert.match(html, /saleAgeDays/);
});

test("commercial reminders resolve composite select values to stable customer and lot ids", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /String\(v\.customerId\)\.split\('\|'\)\[0\]/);
  assert.match(html, /String\(v\.lotId\)\.split\('\|'\)\[0\]/);
  assert.match(html, /function whatsappNumber\(value\)/);
  assert.match(html, /whatsappNumber\(r\.phone\)/);
});
test("dedicated farm Preview is isolated from production Supabase reads", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /const isIsolatedPreview=AfeCiFarmCore\.isIsolatedPreviewHost\(location\.hostname,location\.search\)/);
  assert.match(html, /const supa=isIsolatedPreview\|\|!window\.supabase\?null:window\.supabase\.createClient\(SUPABASE_URL,SUPABASE_KEY\)/);
  const connectStart = html.indexOf("async function connectCloud()");
  const guardIndex = html.indexOf("if(isIsolatedPreview||!supa)", connectStart);
  const queryIndex = html.indexOf("supa.from('products')", connectStart);
  assert.ok(connectStart >= 0 && guardIndex > connectStart && queryIndex > guardIndex);
  assert.match(html, /box\.textContent='🧪 Mode Preview isolé : aucune connexion Supabase\.'/);
});

test("lot cards and detail sheets display age only from the real hatch date", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const coreSource = fs.readFileSync(path.join(__dirname, "..", "ferme-core.js"), "utf8");
  assert.match(html, /const hatch=typeof l\.birthDate==='string'\?l\.birthDate:''/);
  assert.match(html, /const ageText=lotAgeDescription\(l\)/);
  assert.match(html, /Âge actuel : '\+esc\(ageText\)/);
  assert.match(html, /Âge calculé à la date locale du jour : '\+esc\(ageText\)/);
  assert.match(html, /Date réelle d’éclosion : '\+esc\(hatch\|\|'Non renseignée'\)/);
  assert.match(html, /Date réelle d’éclosion \(facultative\)/);
  assert.match(html, /function lotAgeDescription\(lot\)/);
  assert.match(coreSource, /function calculateAge\(birthDate, todayKey\)/);
  assert.match(coreSource, /const birth = parseDateKey\(birthDate\)/);
  assert.match(coreSource, /if \(birthDate === undefined \|\| birthDate === null \|\| String\(birthDate\)\.trim\(\) === ""\)/);
});

test("lot age is refreshed on initial render, local midnight and tab visibility return", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /function scheduleMidnightRefresh\(\)/);
  assert.match(html, /new Date\(now\.getFullYear\(\),now\.getMonth\(\),now\.getDate\(\)\+1,0,0,1\)/);
  assert.match(html, /midnightRefreshTimer=setTimeout\(\(\)=>\{render\(\);scheduleMidnightRefresh\(\)\}/);
  assert.match(html, /document\.addEventListener\('visibilitychange',\(\)=>\{if\(!document\.hidden\)\{render\(\);scheduleMidnightRefresh\(\)\}\}\)/);
  assert.match(html, /\}\);render\(\);document\.getElementById\('cDate'\)/);
  assert.match(html, /scheduleMidnightRefresh\(\);connectCloud\(\)/);
});

test("the verified farm Vercel preview is isolated from Supabase while production is not", () => {
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-dpkm-r22v9f2dr-eddiecoulibaly1-dotcom.vercel.app", ""
  ), true);
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-fqcav3k2z-eddiecoulibaly1-dotcom.vercel.app", ""
  ), false);
  assert.equal(core.isIsolatedPreviewHost("unrelated-project.vercel.app", ""), false);
});

test("only explicitly verified farm deployment aliases are isolated while production and unknown aliases are excluded", () => {
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-3q0zap56u-eddiecoulibaly1-dotcom.vercel.app", ""
  ), true);
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-bbxo66uld-eddiecoulibaly1-dotcom.vercel.app", ""
  ), true);
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-git-fix-ferme-7e6733-eddiecoulibaly1-dotcom.vercel.app", ""
  ), true);
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-3h8b4g4wq-eddiecoulibaly1-dotcom.vercel.app", ""
  ), false);
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-dpkm-r22v9f2dr-eddiecoulibaly1-dotcom.vercel.app", ""
  ), true);
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-fqcav3k2z-eddiecoulibaly1-dotcom.vercel.app", ""
  ), false);
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-ferme-boutique-preview-unverified.vercel.app", ""
  ), false);
});


test("the current Farm project deployment alias is isolated only when explicitly listed", () => {
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-dpkm-git-fix-f-2b8a81-eddiecoulibaly1-dotcom.vercel.app", ""
  ), true);
  assert.equal(core.isIsolatedPreviewHost(
    "afe-ci-independant-dpkm-git-fix-f-unknown-eddiecoulibaly1-dotcom.vercel.app", ""
  ), false);
});
