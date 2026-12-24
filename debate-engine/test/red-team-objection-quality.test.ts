import assert from "node:assert/strict";
import test from "node:test";
import { runDebateAgentStep } from "../src/engine.js";
import type { Debate, Critique } from "../src/types.js";

function fixture(): Debate {
  return {
    id: "adversarial-red-team-test",
    question: "Faut-il financer le projet ?",
    status: "running",
    rounds: [{
      round: 1,
      architect: {
        position: "Financer un pilote limité.",
        claims: [{ id: "claim-budget", statement: "Le budget est suffisant.", type: "fact", confidence: 0.7, evidenceRequired: true }],
        assumptions: [], risks: [], alternatives: [], scoreExpected: 50, nextTests: []
      },
      redTeam: { verdict: "challenge", attacks: [], unresolvedQuestions: [] },
      judge: { status: "revise", winner: "neither", architectScore: 0, redTeamScore: 0,
        architectScorecard: {} as never, redTeamScorecard: {} as never,
        acceptedClaims: [], rejectedClaims: [], criticalDisagreements: [], decision: "", rationale: [] },
      createdAt: "2026-12-23T00:00:00.000Z"
    }],
    config: {
      maxRounds: 2, convergenceScore: 85,
      architect: { provider: "openai", model: "mock" },
      redTeam: { provider: "openai", model: "mock" },
      judge: { provider: "openai", model: "mock" }
    }
  } as Debate;
}

const caller = (critique: Critique) => (async () => critique) as never;

test("rejects a challenge without any objection", async () => {
  await assert.rejects(
    runDebateAgentStep(fixture(), "red_team", 1, caller({ verdict: "challenge", attacks: [], unresolvedQuestions: [] })),
    /RED_TEAM_OBJECTIONS_REQUIRED/
  );
});

test("rejects an objection that does not identify an Architect claim", async () => {
  await assert.rejects(
    runDebateAgentStep(fixture(), "red_team", 1, caller({
      verdict: "challenge",
      attacks: [{ severity: "medium", argument: "Le coût est sous-estimé.", evidenceNeeded: ["Devis"], confidence: 0.8 }],
      unresolvedQuestions: []
    })),
    /RED_TEAM_ATTACK_CLAIM_ID_REQUIRED/
  );
});

test("requires evidence requests for high-impact objections", async () => {
  await assert.rejects(
    runDebateAgentStep(fixture(), "red_team", 1, caller({
      verdict: "challenge",
      attacks: [{ claimId: "claim-budget", severity: "critical", argument: "Le budget ne couvre pas le pilote.", evidenceNeeded: [], confidence: 0.9 }],
      unresolvedQuestions: []
    })),
    /RED_TEAM_ATTACK_EVIDENCE_REQUIRED/
  );
});

test("accepts a traceable objection and marks the Red Team step complete", async () => {
  const result = await runDebateAgentStep(fixture(), "red_team", 1, caller({
    verdict: "challenge",
    attacks: [{ claimId: "claim-budget", severity: "high", argument: "Le budget ne couvre pas le pilote.", evidenceNeeded: ["Devis détaillé"], confidence: 0.9 }],
    unresolvedQuestions: ["Quel est le coût total du pilote ?"]
  }));
  assert.equal(result.rounds[0].redTeamCompleted, true);
  assert.equal(result.rounds[0].redTeam.attacks[0].claimId, "claim-budget");
});


test("applies the same objection gate in the full debate path before calling the Judge", async () => {
  const { runDebate } = await import("../src/engine.js");
  let judgeCalls = 0;
  const modelCaller = (async (input: { schemaName: string }) => {
    if (input.schemaName === "architect_proposal") {
      return {
        position: "Financer un pilote limité.",
        claims: [{ id: "claim-budget", statement: "Le budget est suffisant.", type: "fact", confidence: 0.7, evidenceRequired: true }],
        assumptions: [], risks: [], alternatives: [], scoreExpected: 50, nextTests: []
      };
    }
    if (input.schemaName === "red_team_critique") {
      return { verdict: "challenge", attacks: [], unresolvedQuestions: [] };
    }
    judgeCalls += 1;
    throw new Error("Judge must not be called");
  }) as never;

  await assert.rejects(
    runDebate("Faut-il financer le projet ?", undefined, {
      maxRounds: 1, convergenceScore: 85,
      architect: { provider: "openai", model: "mock" },
      redTeam: { provider: "openai", model: "mock" },
      judge: { provider: "openai", model: "mock" }
    }, modelCaller),
    /RED_TEAM_AGENT_FAILED.*RED_TEAM_OBJECTIONS_REQUIRED/
  );
  assert.equal(judgeCalls, 0);
});
