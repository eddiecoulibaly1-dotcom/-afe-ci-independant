import test from "node:test";
import assert from "node:assert/strict";
import { buildCooRunReconciliation } from "../src/coo-reconciliation.js";

const baseRun = {
  id: "run-1",
  status: "dispatched",
  missions_created: 1,
  plan: { dispatched: [{ missionId: "mission-1", taskCount: 0 }] },
  created_at: new Date().toISOString()
};
const mission = {
  id: "mission-1",
  status: "running",
  progress_percent: 0,
  input_context: { cooRunId: "run-1" },
  result: { task_results: [] }
};

test("integrated attempt audit accepts a contiguous retry and evidence sequence", () => {
  const report = buildCooRunReconciliation({
    runs: [baseRun], missions: [mission], tasks: [],
    events: [
      { id: "failure-1", mission_id: "mission-1", event_type: "mission.failed", payload: { attemptNumber: 1, retryScheduled: true, idempotencyKey: "failure-1" } },
      { id: "retry-1", mission_id: "mission-1", event_type: "mission.retry_scheduled", payload: { attemptNumber: 1, nextAttemptNumber: 2, idempotencyKey: "retry-1" } },
      { id: "submission-2", mission_id: "mission-1", event_type: "mission.deliverables.submitted", payload: { attemptNumber: 2, idempotencyKey: "submission-2" } },
      { id: "review-2", mission_id: "mission-1", event_type: "mission.evidence.reviewed", payload: { attemptNumber: 2, idempotencyKey: "review-2" } }
    ]
  });
  assert.equal(report.findings.filter(f => f.code.startsWith("COO_")).length, 0);
});

test("integrated attempt audit flags stale evidence for the same mission", () => {
  const report = buildCooRunReconciliation({
    runs: [baseRun], missions: [mission], tasks: [],
    events: [
      { id: "retry", mission_id: "mission-1", event_type: "mission.retry_scheduled", payload: { attemptNumber: 1, nextAttemptNumber: 2 } },
      { id: "old-submission", mission_id: "mission-1", event_type: "mission.deliverables.submitted", payload: { attemptNumber: 1 } }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_STALE_ATTEMPT_EVIDENCE" && f.missionId === "mission-1"));
});

test("integrated attempt audit isolates retry history between missions", () => {
  const run = { ...baseRun, missions_created: 2, plan: { dispatched: [{ missionId: "mission-a", taskCount: 0 }, { missionId: "mission-b", taskCount: 0 }] } };
  const missions = [
    { ...mission, id: "mission-a", input_context: { cooRunId: "run-1" } },
    { ...mission, id: "mission-b", input_context: { cooRunId: "run-1" } }
  ];
  const report = buildCooRunReconciliation({
    runs: [run], missions, tasks: [],
    events: [
      { id: "retry-a", mission_id: "mission-a", event_type: "mission.retry_scheduled", payload: { attemptNumber: 2, nextAttemptNumber: 3 } },
      { id: "submission-b", mission_id: "mission-b", event_type: "mission.deliverables.submitted", payload: { attemptNumber: 1 } }
    ]
  });
  assert.equal(report.findings.filter(f => f.code === "COO_STALE_ATTEMPT_EVIDENCE").length, 0);
});

test("integrated attempt audit flags failure claiming a retry without retry event", () => {
  const report = buildCooRunReconciliation({
    runs: [baseRun], missions: [mission], tasks: [],
    events: [{ id: "failure", mission_id: "mission-1", event_type: "mission.failed", payload: { attemptNumber: 1, retryScheduled: true } }]
  });
  assert.ok(report.findings.some(f => f.code === "COO_FAILURE_RETRY_AUDIT_GAP"));
});
