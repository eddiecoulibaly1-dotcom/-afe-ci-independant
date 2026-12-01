import test from "node:test";
import assert from "node:assert/strict";
import { runDebateAgentStep, runDebate } from "../src/engine.js";
import type { Debate, DebateConfig, DebateRound, Proposal, Critique, JudgeDecision } from "../src/types.js";
import type { callModel } from "../src/providers.js";
import { proposalSchema, critiqueSchema, judgeSchema } from "../src/schema.js";

const scorecard = { buyerValue: 80, sellerValue: 80, coteDIvoireFit: 80, marketplaceLiquidity: 80, differentiation: 80, trustFraud: 80, technicalFeasibility: 80, acquisition: 80, monetization: 80 };
const config: DebateConfig = {
  maxRounds: 1, convergenceScore: 85,
  architect: { provider: "openai", model: "mock" },
  redTeam: { provider: "openai", model: "mock" },
  judge: { provider: "openai", model: "mock" }
};
const debate: Debate = { id: "resume-test", question: "Quelle option choisir ?", status: "running", rounds: [], config };
const architect: Proposal = { position: "Option A", claims: [], assumptions: [], risks: [], alternatives: [], scoreExpected: 80, nextTests: [] };
const emptyCritique: Critique = { verdict: "challenge", attacks: [], unresolvedQuestions: [] };
const judge: JudgeDecision = {
  status: "converged", winner: "architect", architectScore: 90, redTeamScore: 20,
  architectScorecard: scorecard, redTeamScorecard: scorecard, acceptedClaims: [], rejectedClaims: [],
  criticalDisagreements: [], decision: "Retenir l'option A.", rationale: []
};
const responses: Record<string, unknown> = { architect_proposal: architect, red_team_critique: emptyCritique, judge_decision: judge };
const mockedCaller: typeof callModel = async <T>(args: Parameters<typeof callModel>[0]): Promise<T> => {
  assert.ok(responses[args.schemaName], "Schéma inattendu : " + args.schemaName);
  return responses[args.schemaName] as T;
};

test("durable orchestration executes architect, red team and judge as resumable steps", async () => {
  const afterArchitect = await runDebateAgentStep(debate, "architect", 1, mockedCaller);
  assert.equal(afterArchitect.status, "running");
  assert.equal(afterArchitect.rounds[0].architect.position, "Option A");
  const afterRedTeam = await runDebateAgentStep(afterArchitect, "red_team", 1, mockedCaller);
  assert.deepEqual(afterRedTeam.rounds[0].redTeam, emptyCritique);
  assert.equal(afterRedTeam.rounds[0].redTeamCompleted, true);
  await assert.rejects(() => runDebateAgentStep(afterRedTeam, "red_team", 1, mockedCaller), /STEP_ALREADY_COMPLETED/);
  // An empty Red Team response is valid; the journal determines recovery order.
  const afterJudge = await runDebateAgentStep(afterRedTeam, "judge", 1, mockedCaller);
  assert.equal(afterJudge.rounds.length, 1);
  assert.notEqual(afterJudge.status, "running");
  assert.ok(afterJudge.finalDecision?.decision);
});


test("Red Team and Judge receive complete prior-round context in durable orchestration", async () => {
  const historyRound: DebateRound = {
    round: 1,
    architect: { ...architect, position: "HISTORIQUE_ARCHITECT_SENTINEL" },
    redTeam: { ...emptyCritique, unresolvedQuestions: ["HISTORIQUE_RED_TEAM_SENTINEL"] },
    redTeamCompleted: true,
    judge: { ...judge, decision: "HISTORIQUE_JUDGE_SENTINEL" },
    evidenceAudit: { records: [], unsupportedCriticalClaims: [], unsupportedHighImpactClaims: [], confidence: 1, blocking: false, nextTests: ["HISTORIQUE_EVIDENCE_SENTINEL"] },
    quantitativeAudit: { applicable: false, status: "not_applicable", options: [], comparison: null, instructions: [] },
    createdAt: "2026-12-01T00:00:00.000Z"
  };
  const twoRoundConfig: DebateConfig = { ...config, maxRounds: 2 };
  const twoRoundDebate: Debate = { ...debate, id: "history-context-test", config: twoRoundConfig, rounds: [historyRound] };
  const captured = new Map<string, string>();
  const historyCaller: typeof callModel = async <T>(args: Parameters<typeof callModel>[0]): Promise<T> => {
    captured.set(args.schemaName, args.prompt);
    assert.ok(responses[args.schemaName], "Schéma inattendu : " + args.schemaName);
    return responses[args.schemaName] as T;
  };

  const afterArchitect = await runDebateAgentStep(twoRoundDebate, "architect", 2, historyCaller);
  const afterRedTeam = await runDebateAgentStep(afterArchitect, "red_team", 2, historyCaller);
  const afterJudge = await runDebateAgentStep(afterRedTeam, "judge", 2, historyCaller);

  assert.ok(captured.get("red_team_critique")?.includes("HISTORIQUE_ARCHITECT_SENTINEL"));
  assert.ok(captured.get("red_team_critique")?.includes("HISTORIQUE_RED_TEAM_SENTINEL"));
  assert.ok(captured.get("judge_decision")?.includes("HISTORIQUE_ARCHITECT_SENTINEL"));
  assert.ok(captured.get("judge_decision")?.includes("HISTORIQUE_JUDGE_SENTINEL"));
  assert.equal(afterJudge.rounds.find(r => r.round === 1)?.architect.position, "HISTORIQUE_ARCHITECT_SENTINEL");
});

test("legacy multi-round orchestration passes prior-round history to Red Team and Judge", async () => {
  const firstArchitect: Proposal = { ...architect, position: "HISTORIQUE_ARCHITECT_SENTINEL" };
  const firstRedTeam: Critique = { ...emptyCritique, unresolvedQuestions: ["HISTORIQUE_RED_TEAM_SENTINEL"] };
  const firstJudge: JudgeDecision = { ...judge, decision: "HISTORIQUE_JUDGE_SENTINEL" };
  const captured = new Map<string, string>();
  let architectCalls = 0;
  let judgeCalls = 0;
  const historyCaller: typeof callModel = async <T>(args: Parameters<typeof callModel>[0]): Promise<T> => {
    captured.set(args.schemaName, args.prompt);
    if (args.schemaName === "architect_proposal") return (architectCalls++ === 0 ? firstArchitect : architect) as T;
    if (args.schemaName === "red_team_critique") return (architectCalls === 1 ? firstRedTeam : emptyCritique) as T;
    if (args.schemaName === "judge_decision") return (judgeCalls++ === 0 ? firstJudge : judge) as T;
    throw new Error("Schéma inattendu : " + args.schemaName);
  };
  const twoRoundConfig: DebateConfig = { ...config, maxRounds: 2 };
  const result = await runDebate("Quelle option choisir ?", undefined, twoRoundConfig, historyCaller);
  assert.equal(result.rounds.length, 2);
  assert.ok(captured.get("red_team_critique")?.includes("HISTORIQUE_ARCHITECT_SENTINEL"));
  assert.ok(captured.get("red_team_critique")?.includes("HISTORIQUE_RED_TEAM_SENTINEL"));
  assert.ok(captured.get("red_team_critique")?.includes("HISTORIQUE_JUDGE_SENTINEL"));
  assert.ok(captured.get("judge_decision")?.includes("HISTORIQUE_ARCHITECT_SENTINEL"));
  assert.ok(captured.get("judge_decision")?.includes("HISTORIQUE_JUDGE_SENTINEL"));
});

test("all provider JSON schemas satisfy strict required-property rules recursively", () => {
  const visit = (schema: any, path: string) => {
    if (!schema || typeof schema !== "object") return;
    if (schema.type === "object" && schema.properties) {
      assert.equal(schema.additionalProperties, false, path + " must reject additional properties");
      assert.deepEqual(
        [...(schema.required ?? [])].sort(),
        Object.keys(schema.properties).sort(),
        path + " must require every declared property for strict JSON output"
      );
      for (const [key, child] of Object.entries(schema.properties)) visit(child, path + "." + key);
    }
    if (schema.items) visit(schema.items, path + "[]");
    for (const [index, branch] of (schema.anyOf ?? []).entries()) visit(branch, path + ".anyOf[" + index + "]");
  };
  visit(proposalSchema, "proposalSchema");
  visit(critiqueSchema, "critiqueSchema");
  visit(judgeSchema, "judgeSchema");
});
