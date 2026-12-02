"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../ferme-core.js");

test("dashboard consolidates animals, orders, feed, cash and species without mutating data", () => {
  const data = {
    lots: [{ species: "Pintade", current: 20 }, { species: "Poulet", current: 10 }],
    orders: [{ status: "Confirmée" }, { status: "Livrée" }],
    feeds: [{ qty: 125.5 }, { qty: 24.5 }],
    finance: [{ type: "Recette", amount: 50000 }, { type: "Dépense", amount: 15000 }],
    health: [{ nextDate: "2026-12-01" }]
  };
  const before = JSON.stringify(data);
  assert.deepEqual(core.calculateFarmDashboard(data, "2026-12-02"), {
    animals: 30, openOrders: 1, feedKg: 150, income: 50000, expenses: 15000,
    cashNet: 35000, overdueHealth: 1, lotCount: 2, bySpecies: { Pintade: 20, Poulet: 10 }
  });
  assert.equal(JSON.stringify(data), before);
});

test("lot forecast distinguishes missing hatch date and estimates sale readiness", () => {
  const forecast = core.forecastLotReadiness({ birthDate: "2026-11-02", saleAgeDays: 100, current: 50 }, "2026-12-02", 45);
  assert.equal(forecast.status, "valid");
  assert.equal(forecast.ageDays, 30);
  assert.equal(forecast.daysUntilReady, 70);
  assert.equal(forecast.readyDate, "2027-02-10");
  assert.equal(forecast.withinHorizon, false);
  assert.equal(core.forecastLotReadiness({ saleAgeDays: 100 }, "2026-12-02").status, "missing");
});

test("health schedule labels overdue, due today and upcoming interventions", () => {
  const schedule = core.listHealthSchedule([
    { id: "a", nextDate: "2026-12-01" },
    { id: "b", nextDate: "2026-12-02" },
    { id: "c", nextDate: "2026-12-07" },
    { id: "bad", nextDate: "2026-02-30" }
  ], "2026-12-02");
  assert.deepEqual(schedule.map(x => x.status), ["overdue", "due", "upcoming"]);
  assert.deepEqual(schedule.map(x => x.daysRemaining), [-1, 0, 5]);
});

test("lot unit cost aggregates categories and divides by the live animal count", () => {
  const result = core.calculateLotUnitCost([
    { category: "Alimentation", amount: 120000 },
    { category: "Santé", amount: 20000 },
    { category: "Alimentation", amount: 10000 }
  ], 50);
  assert.equal(result.totalCost, 150000);
  assert.equal(result.costPerAnimal, 3000);
  assert.deepEqual(result.categories, { Alimentation: 130000, Santé: 20000 });
  assert.equal(core.calculateLotUnitCost([], 0).status, "invalid_live_count");
});

test("growth metrics compute daily gain and target gap from dated weigh-ins", () => {
  const result = core.calculateGrowthMetrics([
    { date: "2026-11-01", weightKg: 0.5 },
    { date: "2026-11-15", weightKg: 1.2 },
    { date: "2026-11-11", weightKg: 1.0 }
  ], 1.5);
  assert.equal(result.latestWeightKg, 1.2);
  assert.equal(result.daysBetween, 14);
  assert.equal(result.averageDailyGainKg, 0.05);
  assert.ok(Math.abs(result.targetGapKg - 0.3) < 1e-9);
  assert.equal(core.calculateGrowthMetrics([], 1.5).status, "no_weight_data");
});

test("cashflow forecast separates recorded totals from future receivables and dated expenses", () => {
  const result = core.forecastCashflow([
    { type: "Recette", amount: 100000, date: "2026-11-20" },
    { type: "Dépense", amount: 30000, date: "2026-11-21" },
    { type: "Dépense", amount: 12000, date: "2026-12-10" },
    { type: "Dépense", amount: 5000, date: "2027-02-01" }
  ], [
    { status: "Confirmée", balanceDue: 25000, expectedPaymentDate: "2026-12-15" },
    { status: "Livrée", balanceDue: 9000, expectedPaymentDate: "2026-12-15" }
  ], 30, "2026-12-02");
  assert.equal(result.recordedNet, 70000);
  assert.equal(result.receivables, 25000);
  assert.equal(result.projectedReceipts, 25000);
  assert.equal(result.plannedExpenses, 12000);
  assert.equal(result.projectedNet, 83000);
});


test("cashflow forecast includes partial-sale receivables and only dated sale receipts", () => {
  const result = core.forecastCashflow([
    {
      type: "Recette", amount: 10000, saleTotal: 20000, balanceDue: 10000,
      date: "2026-12-01", expectedPaymentDate: "2026-12-20"
    },
    {
      type: "Recette", amount: 5000, saleTotal: 15000, balanceDue: 10000,
      date: "2026-12-01"
    }
  ], [], 30, "2026-12-02");
  assert.equal(result.recordedIncome, 15000);
  assert.equal(result.recordedNet, 15000);
  assert.equal(result.receivables, 20000);
  assert.equal(result.projectedReceipts, 10000);
  assert.equal(result.projectedNet, 25000);
});
test("prototype-like species and cost labels remain safe own properties", () => {
  const dashboard = core.calculateFarmDashboard({
    lots: [
      { species: "__proto__", current: 4 },
      { species: "constructor", current: 5 },
      { species: "toString", current: 6 }
    ]
  }, "2026-12-02");
  assert.equal(Object.getPrototypeOf(dashboard.bySpecies), Object.prototype);
  assert.equal(Object.hasOwn(dashboard.bySpecies, "__proto__"), true);
  assert.equal(dashboard.bySpecies["__proto__"], 4);
  assert.equal(dashboard.bySpecies.constructor, 5);
  assert.equal(dashboard.bySpecies.toString, 6);

  const costs = core.calculateLotUnitCost([
    { category: "__proto__", amount: 120 },
    { category: "constructor", amount: 80 }
  ], 2);
  assert.equal(Object.getPrototypeOf(costs.categories), Object.prototype);
  assert.equal(Object.hasOwn(costs.categories, "__proto__"), true);
  assert.equal(costs.categories["__proto__"], 120);
  assert.equal(costs.categories.constructor, 80);
  assert.equal(costs.totalCost, 200);
  assert.equal(Object.prototype.polluted, undefined);
});
