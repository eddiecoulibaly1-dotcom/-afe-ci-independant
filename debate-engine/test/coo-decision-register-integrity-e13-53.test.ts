import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");

test("E13.53 validates persisted decision registers before idempotent orchestration replay", () => {
  assert.match(platform, /validateCooDecisionRegister/);
  assert.match(platform, /function assertCooDecisionRegister/);
  const priorValidation = platform.indexOf("assertPersistedCooDecisionRegister(priorRun.id");
  const replayReturn = platform.indexOf("if (priorRun && ([\"dispatched\",\"cancelled\"].includes(priorRun.status) || priorApprovalPending)");
  assert.ok(priorValidation >= 0, "prior register must be validated");
  assert.ok(replayReturn > priorValidation, "validation must precede idempotent replay return");
});

test("E13.53 validates generated registers before persistence and decisions before mutation", () => {
  const planValidation = platform.indexOf("const decisionRegister = assertCooDecisionRegister(run.id, plan, plan.decisionRegister, run.created_at)");
  const planPersist = platform.indexOf("body: JSON.stringify({ status: \"planning\", plan, error_message: null, completed_at: null })");
  assert.ok(planValidation >= 0 && planPersist > planValidation, "plan register integrity must precede persistence");
  const decisionValidation = platform.indexOf("const existingRegister = assertPersistedCooDecisionRegister(run.id, plan, hasStoredRegister, plan.decisionRegister, run.created_at)");
  const applyDecision = platform.indexOf("const applied = applyCooDecisionRegister(existingRegister");
  assert.ok(decisionValidation >= 0 && applyDecision > decisionValidation, "stored register must be validated before applying DG decision");
});

test("E13.53 reconciliation reports corrupted decision registers as inconsistent", () => {
  assert.match(platform, /decisionRegisterIntegrity: \{ status: decisionRegisterIssues\.length \? "invalid" : "valid"/);
  assert.match(platform, /code: "decision_register_integrity"/);
  assert.match(platform, /severity: "error"/);
});

test("E13.54 binds decision timestamps to the persisted run creation time", () => {
  assert.match(platform, /validateCooDecisionRegister\(runId, entries, expectedCooDecisionRegister\(runId, plan\), runCreatedAt\)/);
  assert.match(platform, /assertPersistedCooDecisionRegister\(priorRun\.id, priorPlan, priorHasDecisionRegister, priorPlan\.decisionRegister, priorRun\.created_at\)/);
  assert.match(platform, /assertPersistedCooDecisionRegister\(run\.id, plan, hasStoredRegister, plan\.decisionRegister, run\.created_at\)/);
  assert.match(platform, /cooDecisionRegisterIssues\(run\.id, plan, registerCandidate, run\.created_at\)/);
});
