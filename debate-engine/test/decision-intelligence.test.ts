import test from "node:test";
import assert from "node:assert/strict";
import { auditClaims } from "../src/evidence.js";
import type { Claim } from "../src/types.js";
import {
  auditRoundContinuity,
  calculateOptionEconomics,
  calculateWeightedComparison,
  classifyDecisionIntent,
  compareEconomics
} from "../src/decision-intelligence.js";

test("classifies investment and FCFA capital questions as financial", () => {
  assert.ok(classifyDecisionIntent("Faut-il investir 50 millions FCFA dans une unité agricole ?").includes("financial"));
  assert.ok(classifyDecisionIntent("Quel financement et quel capital prévoir ?").includes("financial"));
});

test("classifies a profitability comparison as financial and comparative", () => {
  const intents = classifyDecisionIntent("Entre les pintades et les poulets, lequel donne la meilleure rentabilité et le meilleur résultat net ?");
  assert.ok(intents.includes("financial"));
  assert.ok(intents.includes("comparison"));
});

test("calculates complete unit economics without inventing missing inputs", () => {
  const result = calculateOptionEconomics({
    label: "Lot A",
    startingUnits: 100,
    purchaseCostPerUnit: 1500,
    feedCostPerUnit: 2800,
    healthCostPerUnit: 250,
    laborAndOverhead: 30000,
    infrastructureCost: 20000,
    otherCosts: 10000,
    mortalityRate: 0.08,
    salePricePerUnit: 6500,
    cycleDays: 90,
    evidence: { startingUnits: "verified", salePricePerUnit: "estimate" }
  });
  assert.equal(result.soldUnits, 92);
  assert.equal(result.totalCost, 515000);
  assert.equal(result.revenue, 598000);
  assert.equal(result.netResult, 83000);
  assert.equal(result.missingInputs.length, 0);
  assert.equal(result.evidenceSummary.verified, 1);
  assert.equal(result.evidenceSummary.estimate, 1);
  assert.equal(result.evidenceSummary.missing, 7);
});

test("refuses to declare a financial winner when required inputs are missing", () => {
  const incomplete = calculateOptionEconomics({
    label: "Option incomplète",
    startingUnits: 100,
    purchaseCostPerUnit: 1000,
    feedCostPerUnit: 0,
    healthCostPerUnit: 0,
    laborAndOverhead: 0,
    infrastructureCost: 0,
    otherCosts: 0,
    mortalityRate: 0.1,
    salePricePerUnit: Number.NaN
  });
  assert.ok(incomplete.missingInputs.length > 0);
  const complete = calculateOptionEconomics({
    label: "Option complète",
    startingUnits: 10,
    purchaseCostPerUnit: 10,
    feedCostPerUnit: 10,
    healthCostPerUnit: 1,
    laborAndOverhead: 1,
    infrastructureCost: 1,
    otherCosts: 1,
    mortalityRate: 0,
    salePricePerUnit: 50
  });
  assert.equal(compareEconomics(incomplete, complete).winner, "indeterminate");
});

test("validates weighted criteria and computes normalized scores", () => {
  const result = calculateWeightedComparison([
    { id: "margin", label: "Marge", weight: 60, scoreA: 80, scoreB: 60, evidence: "verified" },
    { id: "risk", label: "Risque", weight: 40, scoreA: 50, scoreB: 75, evidence: "estimate" }
  ]);
  assert.equal(result.valid, true);
  assert.equal(result.scoreA, 68);
  assert.equal(result.scoreB, 66);
  assert.equal(result.winner, "A");
});

test("requires the arbiter to explain changes in winner between rounds", () => {
  const audit = auditRoundContinuity([
    { round: 1, architectPosition: "Option A", redTeamAlternative: "Option B", decision: "A", winner: "architect" },
    { round: 2, architectPosition: "Option A", redTeamAlternative: "Option B", decision: "B", winner: "red_team" }
  ]);
  assert.equal(audit.requiresExplanation, true);
  assert.equal(audit.winnerChanges.length, 1);
  assert.equal(audit.winnerChanges[0].explanationRequired, true);
});


test("blank evidence references cannot make a factual claim appear supported", () => {
  const claim: Claim = {
    id: "fact-blank-refs",
    statement: "A factual claim with blank references.",
    type: "fact",
    confidence: 0.95,
    evidenceRequired: true,
    evidenceRefs: ["", "   "]
  };
  const audit = auditClaims([claim]);
  assert.equal(audit.records[0].status, "unsupported");
  assert.deepEqual(audit.records[0].evidenceRefs, []);
  assert.equal(audit.blocking, true);
});

test("evidence references are trimmed and duplicate references are collapsed", () => {
  const claim: Claim = {
    id: "fact-normalized-refs",
    statement: "A factual claim with a declared reference.",
    type: "fact",
    confidence: 0.8,
    evidenceRequired: true,
    evidenceRefs: [" https://example.org/source ", "https://example.org/source", "  "]
  };
  const audit = auditClaims([claim]);
  assert.equal(audit.records[0].status, "supported");
  assert.deepEqual(audit.records[0].evidenceRefs, ["https://example.org/source"]);
});


test("rejects evidence-required claims with malformed confidence even when references exist", () => {
  const invalidValues = [Number.NaN, Number.POSITIVE_INFINITY, -0.01, 1.01, "0.9"] as unknown[];
  for (const confidence of invalidValues) {
    const audit = auditClaims([{
      id: "claim-invalid-confidence",
      statement: "A testable hypothesis with a supplied reference",
      type: "hypothesis",
      confidence: confidence as number,
      evidenceRequired: true,
      evidenceRefs: ["https://example.test/source"]
    }]);
    const record = audit.records[0];
    assert.equal(record.status, "unsupported");
    assert.equal(record.confidence, 0);
    assert.equal(record.impact, "high");
    assert.equal(audit.blocking, true);
    assert.equal(Number.isFinite(audit.confidence), true);
  }
});
test("blank and duplicate claim identifiers block evidence audit", () => {
  const base: Claim = {
    id: "duplicate-fact",
    statement: "A factual claim with a stable identity.",
    type: "fact",
    confidence: 0.9,
    evidenceRequired: true,
    evidenceRefs: ["https://example.test/source"]
  };
  const duplicateAudit = auditClaims([
    base,
    { ...base, statement: "A second claim reuses the same identity." }
  ]);
  assert.equal(duplicateAudit.records.every(record => record.status === "unsupported"), true);
  assert.equal(duplicateAudit.blocking, true);
  assert.deepEqual(duplicateAudit.unsupportedHighImpactClaims, ["duplicate-fact"]);
  assert.ok(duplicateAudit.nextTests.every(item => item.includes("identifiant")));

  const blankAudit = auditClaims([{ ...base, id: "   " }]);
  assert.equal(blankAudit.records[0].claimId, "");
  assert.equal(blankAudit.records[0].status, "unsupported");
  assert.equal(blankAudit.blocking, true);
  assert.match(blankAudit.nextTests[0], /identifiant/);
});


import { auditClaims } from "../src/evidence.js";
import type { Claim } from "../src/types.js";

test("malformed claim entries are rejected without crashing the evidence audit", () => {
  const audit = auditClaims([
    null as unknown as Claim,
    "not-an-object" as unknown as Claim,
    { id: "bad-type", type: "unknown", evidenceRequired: true, confidence: 0.9, evidenceRefs: ["https://example.test"] } as unknown as Claim,
    { id: "bad-requirement", type: "fact", evidenceRequired: "yes", confidence: 0.9, evidenceRefs: ["https://example.test"] } as unknown as Claim
  ]);
  assert.equal(audit.records.length, 4);
  assert.ok(audit.records.every(record => record.status === "unsupported"));
  assert.ok(audit.records.every(record => record.impact === "high"));
  assert.equal(audit.blocking, true);
  assert.equal(Number.isFinite(audit.confidence), true);
});

test("non-array claim payloads fail closed to an empty audit", () => {
  const audit = auditClaims(null as unknown as Claim[]);
  assert.deepEqual(audit.records, []);
  assert.equal(audit.blocking, false);
  assert.equal(audit.confidence, 1);
});
