import assert from "node:assert/strict";
import test from "node:test";
import { runDebate } from "../src/engine.js";

test("full debate persists Red Team completion after a valid critique", async () => {
  const scorecard = {
    buyerValue: 50, sellerValue: 50, coteDIvoireFit: 50,
    marketplaceLiquidity: 50, differentiation: 50, trustFraud: 50,
    technicalFeasibility: 50, acquisition: 50, monetization: 50
  };
  const modelCaller = async ({ schemaName }: { schemaName: string }) => {
    if (schemaName === "architect_proposal") return {
      position: "Pilot mesurable", claims: [{
        id: "claim-1", statement: "Un pilote réduit le risque", type: "hypothesis",
        confidence: 0.5, evidenceRequired: false
      }], assumptions: [], risks: [], alternatives: ["Ne rien lancer"],
      scoreExpected: 50, nextTests: []
    };
    if (schemaName === "red_team_critique") return {
      verdict: "challenge", attacks: [{
        claimId: "claim-1", severity: "medium",
        argument: "Le pilote peut ne pas être représentatif.",
        evidenceNeeded: [], confidence: 0.7
      }], unresolvedQuestions: ["Quelle représentativité ?"]
    };
    return {
      status: "provisional", winner: "neither", architectScore: 50, redTeamScore: 50,
      architectScorecard: scorecard, redTeamScorecard: scorecard,
      acceptedClaims: [], rejectedClaims: [], criticalDisagreements: [],
      decision: "Test supplémentaire requis", rationale: [], confidence: "low",
      risks: [], tests: [], reversalConditions: []
    };
  };
  const debate = await runDebate(
    "Faut-il lancer un pilote ?", undefined,
    {
      maxRounds: 1, convergenceScore: 85,
      architect: { provider: "openai", model: "simulated" },
      redTeam: { provider: "openai", model: "simulated" },
      judge: { provider: "openai", model: "simulated" }
    },
    modelCaller as never
  );
  assert.equal(debate.rounds[0].redTeamCompleted, true);
  assert.equal(debate.status, debate.finalDecision?.status);
  // A simulated provisional verdict cannot override the arbitration policy for tied scores.
  assert.equal(debate.status, "unresolved");
});
