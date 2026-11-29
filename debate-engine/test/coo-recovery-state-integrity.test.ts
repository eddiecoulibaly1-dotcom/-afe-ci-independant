import test from "node:test";
import assert from "node:assert/strict";
import { buildCooRecoveryStateIntegrityReport } from "../src/coo-recovery-state-integrity.js";
import { buildCooRunReconciliation } from "../src/coo-reconciliation.js";

const now = "2026-11-29T01:00:00.000Z";
const before = "2026-11-29T00:50:00.000Z";
const mission = (overrides: Record<string, unknown> = {}) => ({
  id: "m1", status: "queued", attempt_count: 1, max_attempts: 3, lease_token: null, lease_expires_at: null, ...overrides
});
const reaperEvent = (eventType: string, payload: Record<string, unknown>, createdAt = before) => ({
  id: "reaper-1", mission_id: "m1", event_type: eventType, created_at: createdAt, payload
});

test("accepts lease-expiry recovery to queued below the attempt ceiling", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission()],
    events: [reaperEvent("mission.lease_expired_retry_scheduled", { attempt: 1, maxAttempts: 3, recoveredStatus: "queued" })],
    coverage: { generatedAt: now }
  });
  assert.equal(report.summary.findingCount, 0);
});

test("accepts lease-expiry recovery to failed at the attempt ceiling", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission({ status: "failed", attempt_count: 3, max_attempts: 3 })],
    events: [reaperEvent("mission.lease_expired_failed", { attempt: 3, maxAttempts: 3, recoveredStatus: "failed" })],
    coverage: { generatedAt: now }
  });
  assert.equal(report.summary.findingCount, 0);
});

test("detects reaper event disposition inconsistent with the attempt ceiling", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission()],
    events: [reaperEvent("mission.lease_expired_failed", { attempt: 1, maxAttempts: 3, recoveredStatus: "failed" })],
    coverage: { generatedAt: now }
  });
  assert.ok(report.findings.some(f => f.code === "COO_RECOVERY_EVENT_DISPOSITION_INCONSISTENT"));
});

test("flags queued missions at or beyond max attempts", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission({ attempt_count: 3, max_attempts: 3 })], events: [], coverage: { generatedAt: now }
  });
  assert.ok(report.findings.some(f => f.code === "COO_QUEUED_MISSION_AT_ATTEMPT_LIMIT"));
});

test("running mission requires token and valid lease expiry", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission({ status: "running", lease_token: null, lease_expires_at: null })], events: [], coverage: { generatedAt: now }
  });
  assert.ok(report.findings.some(f => f.code === "COO_RUNNING_LEASE_TOKEN_MISSING"));
  assert.ok(report.findings.some(f => f.code === "COO_RUNNING_LEASE_EXPIRY_INVALID"));
});

test("running mission with expired lease is medium severity rather than a duplicate-dispatch instruction", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission({ status: "running", lease_token: "opaque-token", lease_expires_at: before })], events: [], coverage: { generatedAt: now }
  });
  const finding = report.findings.find(f => f.code === "COO_RUNNING_LEASE_EXPIRED");
  assert.equal(finding?.severity, "medium");
});

test("non-running mission with residual lease fields is flagged without revealing token", () => {
  const secret = "opaque-secret-lease-token";
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission({ status: "completed", lease_token: secret, lease_expires_at: before })], events: [], coverage: { generatedAt: now }
  });
  const finding = report.findings.find(f => f.code === "COO_NON_RUNNING_LEASE_RESIDUAL");
  assert.ok(finding);
  assert.equal(JSON.stringify(report).includes(secret), false);
});

test("retry-scheduled event must be retryable, below ceiling and have positive delay", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission()],
    events: [{ id: "retry", mission_id: "m1", event_type: "mission.retry_scheduled", created_at: before, payload: { attempt: 3, maxAttempts: 3, retryable: false, next_delay_seconds: 0 } }],
    coverage: { generatedAt: now }
  });
  assert.ok(report.findings.some(f => f.code === "COO_RECOVERY_RETRY_DISPOSITION_INCONSISTENT"));
});

test("terminal mission.failed cannot be marked retryable before the ceiling", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission({ status: "failed" })],
    events: [{ id: "failure", mission_id: "m1", event_type: "mission.failed", created_at: before, payload: { attempt: 1, maxAttempts: 3, retryable: true } }],
    coverage: { generatedAt: now }
  });
  assert.ok(report.findings.some(f => f.code === "COO_RECOVERY_FAILURE_PREMATURE_TERMINAL"));
});

test("retry and terminal failure for the same attempt are contradictory", () => {
  const report = buildCooRecoveryStateIntegrityReport({
    missions: [mission()],
    events: [
      { id: "retry", mission_id: "m1", event_type: "mission.retry_scheduled", created_at: before, payload: { attempt: 1, maxAttempts: 3, retryable: true, next_delay_seconds: 60 } },
      { id: "failed", mission_id: "m1", event_type: "mission.failed", created_at: now, payload: { attempt: 1, maxAttempts: 3, retryable: true } }
    ], coverage: { generatedAt: now }
  });
  assert.ok(report.findings.some(f => f.code === "COO_RECOVERY_CONFLICTING_DISPOSITIONS_SAME_ATTEMPT"));
});

test("reaper state mismatch is detected but later worker disposition supersedes it", () => {
  const mismatch = buildCooRecoveryStateIntegrityReport({
    missions: [mission({ status: "failed" })],
    events: [reaperEvent("mission.lease_expired_retry_scheduled", { attempt: 1, maxAttempts: 3, recoveredStatus: "queued" })],
    coverage: { generatedAt: now }
  });
  assert.ok(mismatch.findings.some(f => f.code === "COO_RECOVERY_CURRENT_STATUS_MISMATCH"));
  const superseded = buildCooRecoveryStateIntegrityReport({
    missions: [mission({ status: "failed" })],
    events: [
      reaperEvent("mission.lease_expired_retry_scheduled", { attempt: 1, maxAttempts: 3, recoveredStatus: "queued" }),
      { id: "later-fail", mission_id: "m1", event_type: "mission.failed", created_at: now, payload: { attempt: 2, maxAttempts: 3, retryable: false } }
    ], coverage: { generatedAt: now }
  });
  assert.equal(superseded.findings.some(f => f.code === "COO_RECOVERY_CURRENT_STATUS_MISMATCH"), false);
});

test("reconciliation links recovery-state findings to the COO run", () => {
  const report = buildCooRunReconciliation({
    runs: [{ id: "run-1", status: "dispatched", missions_created: 1, plan: { dispatched: [{ missionId: "m1", taskCount: 0 }] } }],
    missions: [mission({ status: "running", input_context: { cooRunId: "run-1" } })],
    tasks: [], events: [], coverage: { generatedAt: now }
  });
  const finding = report.findings.find(f => f.code === "COO_RUNNING_LEASE_TOKEN_MISSING");
  assert.equal(finding?.runId, "run-1");
  assert.equal(finding?.missionId, "m1");
});
