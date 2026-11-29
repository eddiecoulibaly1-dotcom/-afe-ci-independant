import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { classifyPublicationRecoveryOutcome } from "../src/autonomous-agents/publication-recovery-outcome.js";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");

test("complete recovery maps to awaiting-validation and suppresses retry without completion", () => {
  const outcome = classifyPublicationRecoveryOutcome({
    complete: true, publicationId: "pub-complete", blockedCount: 0, progressPercent: 100,
  }, "mission-1", new Error("lost response after commit"), 2);
  assert.ok(outcome);
  assert.equal(outcome.tickStatus, "awaiting_validation");
  assert.deepEqual(outcome.response, {
    claimed: true, completed: false, missionId: "mission-1", awaitingCooValidation: true, paused: false,
    publicationRecovered: true, publicationId: "pub-complete", blockedTasks: 0, progressPercent: 100,
    retryScheduled: false, workerFailureSuppressed: true, recoveryOutcome: "awaiting_validation",
    dispatchedMessages: 2, postCommitError: "lost response after commit",
  });
});

test("partial recovery maps to paused and keeps retries suppressed", () => {
  const outcome = classifyPublicationRecoveryOutcome({
    complete: false, publicationId: "pub-partial", blockedCount: 1, progressPercent: 60,
  }, "mission-2", "tick write failed");
  assert.ok(outcome);
  assert.equal(outcome.tickStatus, "paused");
  assert.equal(outcome.response.completed, false);
  assert.equal(outcome.response.paused, true);
  assert.equal(outcome.response.awaitingCooValidation, false);
  assert.equal(outcome.response.retryScheduled, false);
  assert.equal(outcome.response.workerFailureSuppressed, true);
  assert.equal(outcome.response.recoveryOutcome, "paused");
  assert.equal(outcome.response.postCommitError, "tick write failed");
});

test("invalid recovered snapshots cannot be classified", () => {
  assert.equal(classifyPublicationRecoveryOutcome(null, "mission-3"), null);
  assert.equal(classifyPublicationRecoveryOutcome({ complete: "yes", publicationId: "p", blockedCount: 0, progressPercent: 100 } as any, "mission-3"), null);
  assert.equal(classifyPublicationRecoveryOutcome({ complete: true, publicationId: "p", blockedCount: 0, progressPercent: 100 } as any, null as any), null);
  assert.equal(classifyPublicationRecoveryOutcome({ complete: true, publicationId: "", blockedCount: 0, progressPercent: 100 }, "mission-3"), null);
  assert.equal(classifyPublicationRecoveryOutcome({ complete: true, publicationId: "p", blockedCount: 1, progressPercent: 100 }, "mission-3"), null);
  assert.equal(classifyPublicationRecoveryOutcome({ complete: true, publicationId: "p", blockedCount: 0, progressPercent: 99 }, "mission-3"), null);
  assert.equal(classifyPublicationRecoveryOutcome({ complete: false, publicationId: "p", blockedCount: -1, progressPercent: 60 }, "mission-3"), null);
  assert.equal(classifyPublicationRecoveryOutcome({ complete: false, publicationId: "p", blockedCount: 0, progressPercent: 101 }, "mission-3"), null);
});

test("both cron and workspace worker failure paths use the shared recovery outcome contract", () => {
  assert.ok(worker.includes("classifyPublicationRecoveryOutcome(committedPublication,claim.mission_id,error,tick?.dispatchedCount)"));
  assert.ok(worker.includes("classifyPublicationRecoveryOutcome(committedPublication,claim.mission_id,error,dispatched)"));
});
