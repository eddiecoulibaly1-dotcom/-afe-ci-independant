import assert from "node:assert/strict";
import test from "node:test";
import { applyConvergencePolicy } from "../src/engine.js";
import type { JudgeDecision, Scorecard } from "../src/types.js";

const scorecard: Scorecard = {
  buyerValue: 80, sellerValue: 80, coteDIvoireFit: 80,
  marketplaceLiquidity: 80, differentiation: 80, trustFraud: 80,
  technicalFeasibility: 80, acquisition: 80, monetization: 80
};

function judge(evidenceAudit?: JudgeDecision["evidenceAudit"]): JudgeDecision {
  return {
    status: "revise", winner: "architect", architectScore: 90, redTeamScore: 70,
    architectScorecard: scorecard, redTeamScorecard: scorecard,
    acceptedClaims: ["Claim declared by the architect"], rejectedClaims: [],
    criticalDisagreements: [], decision: "The architect appears stronger.",
    rationale: ["The score difference is substantial."], confidence: "high",
    evidenceAudit
  };
}

test("a missing evidence audit cannot produce a converged high-confidence verdict", () => {
  const result = applyConvergencePolicy(judge(), 0, 0, true);
  assert.equal(result.status, "provisional");
  assert.notEqual(result.confidence, "high");
  assert.ok(result.tests?.some((item) => item.includes("audit des preuves")));
});

test("a blocking evidence audit prevents convergence despite a large score gap", () => {
  const result = applyConvergencePolicy(judge({
    records: [], unsupportedCriticalClaims: [], unsupportedHighImpactClaims: [],
    confidence: 0, blocking: true, nextTests: ["Verify the evidence"]
  }), 0, 0, true);
  assert.equal(result.status, "provisional");
  assert.notEqual(result.confidence, "high");
});
