import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildDebateStepInputSnapshot } from "../src/durable-step-input.js";
import type { Debate } from "../src/types.js";

const round = (number: number, objective?: string) => ({
  round: number,
  architect: { position: `proposal ${number}`, claims: [], assumptions: [], risks: [], alternatives: [], scoreExpected: 0, nextTests: [] },
  evidenceAudit: { records: [], unsupportedCriticalClaims: [], unsupportedHighImpactClaims: [], confidence: 1, blocking: false, nextTests: [] },
  quantitativeAudit: undefined,
  redTeam: { verdict: "challenge" as const, attacks: [], unresolvedQuestions: [] },
  redTeamCompleted: number < 2,
  judge: { status: "revise" as const, winner: "neither" as const, architectScore: 0, redTeamScore: 0, architectScorecard: {}, redTeamScorecard: {}, acceptedClaims: [], rejectedClaims: [], criticalDisagreements: [], decision: "", rationale: [], nextRoundObjective: objective },
  createdAt: `2026-12-01T00:0${number}:00.000Z`
}) as Debate["rounds"][number];

const debate = (): Debate => ({
  id: "debate-test",
  userId: "private-user",
  workspaceId: "private-workspace",
  question: "Question test",
  context: "Contexte test",
  status: "running",
  rounds: [round(1, "objectif 2"), round(2, "objectif 3")],
  config: {
    maxRounds: 3,
    convergenceScore: 82,
    architect: { provider: "openai", model: "model-a" },
    redTeam: { provider: "gemini", model: "model-b" },
    judge: { provider: "openai", model: "model-c" }
  }
});

test("durable Architect snapshot retains prior rounds and objective without identity fields", () => {
  const input = buildDebateStepInputSnapshot(debate(), 3, "architect");
  assert.deepEqual(input.priorRounds, [round(1, "objectif 2"), round(2, "objectif 3")]);
  assert.equal(input.nextRoundObjective, "objectif 3");
  assert.equal(input.currentRound, null);
  assert.equal(input.finalRound, true);
  assert.deepEqual(input.agent, { provider: "openai", model: "model-a" });
  assert.equal("userId" in input, false);
  assert.equal("workspaceId" in input, false);
});

test("durable Red Team snapshot includes its current proposal and prior history", () => {
  const state = debate();
  const input = buildDebateStepInputSnapshot(state, 2, "red_team");
  assert.deepEqual(input.priorRounds, [round(1, "objectif 2")]);
  assert.deepEqual(input.currentRound, round(2, "objectif 3"));
  assert.equal(input.nextRoundObjective, null);
  assert.deepEqual(input.agent, { provider: "gemini", model: "model-b" });
});

test("durable Judge snapshot includes current critique, prior history and convergence policy", () => {
  const state = debate();
  const input = buildDebateStepInputSnapshot(state, 2, "judge");
  assert.deepEqual(input.priorRounds, [round(1, "objectif 2")]);
  assert.deepEqual(input.currentRound, round(2, "objectif 3"));
  assert.equal(input.convergenceScore, 82);
  assert.equal(input.finalRound, false);
  assert.deepEqual(input.agent, { provider: "openai", model: "model-c" });
});

test("snapshot filters future rounds to keep step inputs consistent", () => {
  const input = buildDebateStepInputSnapshot(debate(), 1, "architect");
  assert.deepEqual(input.priorRounds, []);
  assert.equal(input.nextRoundObjective, null);
});

test("durable advance endpoint records the full role-aware input snapshot", () => {
  const server = readFileSync(fileURLToPath(new URL("../src/server.ts", import.meta.url)), "utf8");
  assert.match(server, /buildDebateStepInputSnapshot\(state,round,role\)/);
});
