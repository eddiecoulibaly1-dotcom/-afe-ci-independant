import test from "node:test";
import assert from "node:assert/strict";
import { buildCooWorkspaceRetryIntegrityReport } from "../src/coo-workspace-retry-integrity.js";
import { buildCooRunReconciliation } from "../src/coo-reconciliation.js";

test("detects idempotency key reused across different missions", () => {
  const report = buildCooWorkspaceRetryIntegrityReport({
    events: [
      { id: "retry-a", mission_id: "mission-a", event_type: "mission.retry_scheduled", idempotency_key: "workspace-key-1" },
      { id: "retry-b", mission_id: "mission-b", event_type: "mission.retry_scheduled", idempotency_key: "workspace-key-1" }
    ]
  });
  const finding = report.findings.find(f => f.code === "COO_WORKSPACE_IDEMPOTENCY_KEY_CROSS_MISSION_COLLISION");
  assert.equal(finding?.severity, "high");
  assert.deepEqual(finding?.missionIds, ["mission-a", "mission-b"]);
  assert.deepEqual(finding?.eventIds, ["retry-a", "retry-b"]);
});

test("does not report same-mission key reuse as cross-mission collision", () => {
  const report = buildCooWorkspaceRetryIntegrityReport({
    events: [
      { id: "retry-a", mission_id: "mission-a", event_type: "mission.retry_scheduled", idempotency_key: "same-key" },
      { id: "retry-b", mission_id: "mission-a", event_type: "mission.retry_scheduled", idempotency_key: "same-key" }
    ]
  });
  assert.equal(report.findings.filter(f => f.code === "COO_WORKSPACE_IDEMPOTENCY_KEY_CROSS_MISSION_COLLISION").length, 0);
  assert.equal(report.findings.filter(f => f.code === "COO_RETRY_EVENT_ATTEMPT_METADATA_MISSING").length, 2);
});

test("flags retry events with no attempt metadata", () => {
  const report = buildCooWorkspaceRetryIntegrityReport({
    events: [{ id: "retry-missing", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: {} }]
  });
  assert.ok(report.findings.some(f => f.code === "COO_RETRY_EVENT_ATTEMPT_METADATA_MISSING"));
});

test("detects concurrent duplicate retry schedules for one source attempt", () => {
  const report = buildCooWorkspaceRetryIntegrityReport({
    events: [
      { id: "retry-a", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: { attemptNumber: 2, nextAttemptNumber: 3, idempotencyKey: "key-a" } },
      { id: "retry-b", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: { attemptNumber: 2, nextAttemptNumber: 3, idempotencyKey: "key-b" } }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_RETRY_DUPLICATE_SCHEDULE_FOR_ATTEMPT"));
});

test("detects concurrent retry schedules even when they reuse the same idempotency key", () => {
  const report = buildCooWorkspaceRetryIntegrityReport({
    events: [
      { id: "retry-a", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: { attemptNumber: 2, nextAttemptNumber: 3, idempotencyKey: "same-key" } },
      { id: "retry-b", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: { attemptNumber: 2, nextAttemptNumber: 3, idempotencyKey: "same-key" } }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_RETRY_DUPLICATE_SCHEDULE_FOR_ATTEMPT"));
});

test("flags terminal evidence missing attempt metadata after retry", () => {
  const report = buildCooWorkspaceRetryIntegrityReport({
    events: [
      { id: "retry", mission_id: "mission-a", event_type: "mission.retry_scheduled", created_at: "2026-11-28T10:00:00Z", payload: { attemptNumber: 1, nextAttemptNumber: 2 } },
      { id: "submission", mission_id: "mission-a", event_type: "mission.deliverables.submitted", created_at: "2026-11-28T10:05:00Z", payload: { summary: "submitted" } }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_TERMINAL_EVIDENCE_ATTEMPT_METADATA_MISSING_AFTER_RETRY"));
});

test("does not infer stale provenance when terminal event predates retry", () => {
  const report = buildCooWorkspaceRetryIntegrityReport({
    events: [
      { id: "submission", mission_id: "mission-a", event_type: "mission.deliverables.submitted", created_at: "2026-11-28T09:55:00Z", payload: {} },
      { id: "retry", mission_id: "mission-a", event_type: "mission.retry_scheduled", created_at: "2026-11-28T10:00:00Z", payload: { attemptNumber: 1, nextAttemptNumber: 2 } }
    ]
  });
  assert.equal(report.findings.filter(f => f.code === "COO_TERMINAL_EVIDENCE_ATTEMPT_METADATA_MISSING_AFTER_RETRY").length, 0);
});

test("downgrades workspace idempotency collision severity with partial event coverage", () => {
  const report = buildCooWorkspaceRetryIntegrityReport({
    events: [
      { id: "retry-a", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: { idempotencyKey: "shared" } },
      { id: "retry-b", mission_id: "mission-b", event_type: "mission.retry_scheduled", payload: { idempotencyKey: "shared" } }
    ],
    coverage: { eventsTruncated: true }
  });
  assert.equal(report.findings.find(f => f.code === "COO_WORKSPACE_IDEMPOTENCY_KEY_CROSS_MISSION_COLLISION")?.severity, "medium");
  assert.equal(report.coverage.partial, true);
});

test("integrates workspace collision finding into run reconciliation", () => {
  const run = {
    id: "run-1",
    status: "dispatched",
    missions_created: 2,
    plan: { dispatched: [{ missionId: "mission-a", taskCount: 0 }, { missionId: "mission-b", taskCount: 0 }] }
  };
  const missions = [
    { id: "mission-a", status: "running", input_context: { cooRunId: "run-1" } },
    { id: "mission-b", status: "running", input_context: { cooRunId: "run-1" } }
  ];
  const events = [
    { id: "retry-a", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: { idempotencyKey: "shared-key" } },
    { id: "retry-b", mission_id: "mission-b", event_type: "mission.retry_scheduled", payload: { idempotencyKey: "shared-key" } }
  ];
  const report = buildCooRunReconciliation({ runs: [run], missions, tasks: [], events });
  const finding = report.findings.find(f => f.code === "COO_WORKSPACE_IDEMPOTENCY_KEY_CROSS_MISSION_COLLISION");
  assert.equal(finding?.runId, "run-1");
  assert.equal(finding?.missionId, undefined);
  assert.equal(report.coverage.partial, false);
});
