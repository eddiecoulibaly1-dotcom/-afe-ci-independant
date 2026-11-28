import test from "node:test";
import assert from "node:assert/strict";
import { buildCooAttemptIntegrityReport } from "../src/coo-attempt-integrity.js";

const cleanRetry = [
  { id: "fail-1", mission_id: "mission-1", event_type: "mission.failed", payload: { attemptNumber: 1, retryScheduled: true, idempotencyKey: "fail:m1:a1" } },
  { id: "retry-1", mission_id: "mission-1", event_type: "mission.retry_scheduled", payload: { attemptNumber: 1, nextAttemptNumber: 2, idempotencyKey: "retry:m1:a1" } },
  { id: "submit-2", mission_id: "mission-1", event_type: "mission.deliverables.submitted", payload: { attemptNumber: 2, idempotencyKey: "submit:m1:a2" } },
  { id: "review-2", mission_id: "mission-1", event_type: "mission.evidence.reviewed", payload: { attemptNumber: 2, idempotencyKey: "review:m1:a2" } }
];

test("accepts a contiguous failure -> retry -> new-attempt evidence sequence", () => {
  const report = buildCooAttemptIntegrityReport({ events: cleanRetry, expectedMissionId: "mission-1" });
  assert.equal(report.summary.findingCount, 0);
  assert.equal(report.coverage.partial, false);
});

test("detects a retry attempt jump", () => {
  const report = buildCooAttemptIntegrityReport({
    events: [{ id: "retry-gap", mission_id: "mission-1", event_type: "mission.retry_scheduled", payload: { attemptNumber: 1, nextAttemptNumber: 3 } }]
  });
  assert.ok(report.findings.some(f => f.code === "COO_RETRY_SEQUENCE_GAP"));
});

test("detects terminal evidence from a stale attempt after retry", () => {
  const report = buildCooAttemptIntegrityReport({
    events: [
      { id: "retry", mission_id: "mission-1", event_type: "mission.retry_scheduled", payload: { attemptNumber: 1, nextAttemptNumber: 2 } },
      { id: "old-submit", mission_id: "mission-1", event_type: "mission.deliverables.submitted", payload: { attemptNumber: 1 } }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_STALE_ATTEMPT_EVIDENCE"));
});

test("detects duplicate idempotency keys and cross-event key collisions", () => {
  const report = buildCooAttemptIntegrityReport({
    events: [
      { id: "retry-a", mission_id: "mission-1", event_type: "mission.retry_scheduled", payload: { idempotencyKey: "same-key", attemptNumber: 1, nextAttemptNumber: 2 } },
      { id: "retry-b", mission_id: "mission-1", event_type: "mission.retry_scheduled", payload: { idempotencyKey: "same-key", attemptNumber: 1, nextAttemptNumber: 2 } },
      { id: "failure", mission_id: "mission-1", event_type: "mission.failed", payload: { idempotencyKey: "collision", attemptNumber: 2 } },
      { id: "review", mission_id: "mission-1", event_type: "mission.evidence.reviewed", payload: { idempotencyKey: "collision", attemptNumber: 2 } }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_DUPLICATE_EVENT_IDEMPOTENCY_KEY"));
  assert.ok(report.findings.some(f => f.code === "COO_EVENT_IDEMPOTENCY_KEY_COLLISION"));
});

test("detects invalid and conflicting attempt fields plus mismatched mission/run IDs", () => {
  const report = buildCooAttemptIntegrityReport({
    events: [{
      id: "bad-event", mission_id: "mission-1", event_type: "mission.failed",
      payload: { attemptNumber: 2, attempt: 4, nextAttemptNumber: "zero", missionId: "mission-other", runId: "run-other" }
    }],
    expectedMissionId: "mission-1",
    expectedRunId: "run-1"
  });
  assert.ok(report.findings.some(f => f.code === "COO_ATTEMPT_NUMBER_INVALID"));
  assert.ok(report.findings.some(f => f.code === "COO_ATTEMPT_NUMBER_CONFLICT"));
  assert.ok(report.findings.some(f => f.code === "COO_EVENT_MISSION_ID_MISMATCH"));
  assert.ok(report.findings.some(f => f.code === "COO_EVENT_RUN_ID_MISMATCH"));
});

test("detects failure claiming a retry without matching retry audit", () => {
  const report = buildCooAttemptIntegrityReport({
    events: [{ id: "failure", mission_id: "mission-1", event_type: "mission.failed", payload: { attemptNumber: 2, retryScheduled: true } }]
  });
  assert.ok(report.findings.some(f => f.code === "COO_FAILURE_RETRY_AUDIT_GAP"));
});

test("downgrades retry-sequence confidence when event retrieval is truncated", () => {
  const report = buildCooAttemptIntegrityReport({
    events: [{ id: "retry-gap", mission_id: "mission-1", event_type: "mission.retry_scheduled", payload: { attemptNumber: 1, nextAttemptNumber: 3 } }],
    coverage: { eventsTruncated: true }
  });
  const finding = report.findings.find(f => f.code === "COO_RETRY_SEQUENCE_GAP");
  assert.equal(finding?.severity, "medium");
  assert.equal(report.coverage.partial, true);
});


test("does not compare retry attempts across different missions", () => {
  const report = buildCooAttemptIntegrityReport({
    events: [
      { id: "retry-mission-a", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: { attemptNumber: 2, nextAttemptNumber: 3 } },
      { id: "submit-mission-b", mission_id: "mission-b", event_type: "mission.deliverables.submitted", payload: { attemptNumber: 1 } }
    ]
  });
  assert.equal(report.findings.filter(f => f.code === "COO_STALE_ATTEMPT_EVIDENCE").length, 0);
});
