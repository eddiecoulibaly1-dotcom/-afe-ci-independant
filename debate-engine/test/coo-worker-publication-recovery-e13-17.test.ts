import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
const verifier = await readFile(new URL("../src/autonomous-agents/publication-recovery.ts", import.meta.url), "utf8");
const outcome = await readFile(new URL("../src/autonomous-agents/publication-recovery-outcome.ts", import.meta.url), "utf8");

test("worker delegates post-commit recovery to the shared pure snapshot verifier", () => {
  assert.match(worker, /verifyCommittedPublicationSnapshot/);
  assert.match(worker, /afe_operational_tasks\?workspace_id=eq\./);
  assert.match(worker, /return verifyCommittedPublicationSnapshot\(mission,events,\{missionId:claim\.mission_id,workspaceId:claim\.workspace_id,submittingAgentId:claim\.agent_id\},operationalTasks\)/);
  assert.match(worker, /async function reconcileCommittedPublication\(claim:Claim\)/);
  assert.match(worker, /catch\{return null;\}/);
  assert.match(verifier, /export function verifyCommittedPublicationSnapshot/);
});

test("both global and workspace worker error paths use the stable recovery classifier", () => {
  assert.equal((worker.match(/const committedPublication=await reconcileCommittedPublication\(claim\)/g) || []).length, 2);
  assert.match(worker, /classifyPublicationRecoveryOutcome\(committedPublication,claim\.mission_id,error,tick\?\.dispatchedCount\)/);
  assert.match(worker, /classifyPublicationRecoveryOutcome\(committedPublication,claim\.mission_id,error,dispatched\)/);
  assert.ok(outcome.includes("retryScheduled: false"));
  assert.ok(outcome.includes("workerFailureSuppressed: true"));
  assert.ok(outcome.includes("completed: false"));
  assert.match(outcome, /postCommitError/);
});
