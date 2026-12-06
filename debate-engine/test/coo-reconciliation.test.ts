import test from "node:test";
import assert from "node:assert/strict";
import { buildCooRunReconciliation } from "../src/coo-reconciliation.js";

const run = {
  id: "run-1",
  status: "dispatched",
  missions_created: 1,
  plan: { dispatched: [{ missionId: "mission-1", taskCount: 1, departmentSlug: "operations" }] },
  created_at: new Date().toISOString()
};
const mission = {
  id: "mission-1",
  status: "completed",
  progress_percent: 100,
  input_context: { cooRunId: "run-1" },
  result: { task_results: [{ taskId: "task-1", status: "done", progressPercent: 100, deliverable: "Un livrable concret et vérifiable de plus de vingt caractères." }] }
};
const task = { id: "task-1", mission_id: "mission-1", status: "done", progress_percent: 100 };
const events = [
  { mission_id: "mission-1", event_type: "mission.deliverables.submitted" },
  { mission_id: "mission-1", event_type: "mission.evidence.reviewed" }
];

test("clean run-to-mission-to-task-to-review chain has no findings", () => {
  const report = buildCooRunReconciliation({ runs: [run], missions: [mission], tasks: [task], events });
  assert.equal(report.summary.findingCount, 0);
  assert.equal(report.summary.linkedMissionCount, 1);
  assert.equal(report.summary.linkedTaskCount, 1);
  assert.equal(report.coverage.partial, false);
});

test("detects missing dispatch mission and mismatch in run mission counter", () => {
  const report = buildCooRunReconciliation({ runs: [{ ...run, missions_created: 2 }], missions: [], tasks: [], events: [] });
  assert.ok(report.findings.some(f => f.code === "RUN_MISSION_COUNT_MISMATCH"));
  assert.ok(report.findings.some(f => f.code === "RUN_MISSION_MISSING"));
  assert.ok(report.findings.some(f => f.code === "RUN_PLANNED_MISSION_NOT_FOUND"));
});

test("detects task count divergence and completed tasks without evidence", () => {
  const report = buildCooRunReconciliation({
    runs: [run],
    missions: [mission],
    tasks: [{ ...task, status: "done" }, { id: "task-2", mission_id: "mission-1", status: "done", progress_percent: 100 }],
    events
  });
  assert.ok(report.findings.some(f => f.code === "MISSION_TASK_COUNT_MISMATCH"));
  assert.ok(report.findings.some(f => f.code === "TASK_DONE_WITHOUT_EVIDENCE"));
  assert.ok(report.findings.some(f => f.code === "MISSION_TASK_EVIDENCE_COVERAGE_GAP"));
});

test("detects completed mission with incomplete tasks and missing review audit", () => {
  const report = buildCooRunReconciliation({
    runs: [run],
    missions: [mission],
    tasks: [{ ...task, status: "in_progress", progress_percent: 45 }],
    events: [{ mission_id: "mission-1", event_type: "mission.deliverables.submitted" }]
  });
  assert.ok(report.findings.some(f => f.code === "MISSION_COMPLETED_WITH_INCOMPLETE_TASKS"));
  assert.ok(report.findings.some(f => f.code === "MISSION_COMPLETED_WITHOUT_REVIEW_EVENT"));
});

test("detects orphan tasks, stale planning runs and missing pending-review audit", () => {
  const staleRun = { id: "run-stale", status: "planning", missions_created: 0, created_at: new Date(Date.now() - 20 * 60 * 1000).toISOString() };
  const pendingMission = { ...mission, id: "mission-pending", status: "paused", input_context: { cooRunId: "run-stale" }, result: { coo_review: { status: "pending" }, task_results: [] } };
  const report = buildCooRunReconciliation({
    runs: [staleRun],
    missions: [pendingMission],
    tasks: [{ id: "orphan", mission_id: "mission-missing", status: "queued" }],
    events: []
  });
  assert.ok(report.findings.some(f => f.code === "RUN_STALE_PLANNING"));
  assert.ok(report.findings.some(f => f.code === "ORPHAN_TASK"));
  assert.ok(report.findings.some(f => f.code === "MISSION_PENDING_REVIEW_WITHOUT_AUDIT_EVENT"));
});

test("partial retrieval downgrades missing-record confidence and is surfaced in coverage", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [], tasks: [], events: [],
    coverage: { missionsTruncated: true, eventsTruncated: true }
  });
  assert.equal(report.coverage.partial, true);
  assert.equal(report.findings.find(f => f.code === "RUN_MISSION_COUNT_MISMATCH")?.severity, "medium");
  assert.equal(report.findings.find(f => f.code === "RUN_MISSION_MISSING")?.severity, "medium");
});


test("detects duplicate dispatch mission references and extra task evidence IDs", () => {
  const duplicateRun = { ...run, plan: { dispatched: [{ missionId: "mission-1", taskCount: 1 }, { missionId: "mission-1", taskCount: 1 }] } };
  const missionWithExtraEvidence = { ...mission, result: { task_results: [...mission.result.task_results, { taskId: "unexpected-task", status: "done", progressPercent: 100, deliverable: "Une preuve non reliée à une tâche persistée." }] } };
  const report = buildCooRunReconciliation({ runs: [duplicateRun], missions: [missionWithExtraEvidence], tasks: [task], events });
  assert.ok(report.findings.some(f => f.code === "RUN_DUPLICATE_DISPATCH_MISSION_ID"));
  assert.ok(report.findings.some(f => f.code === "MISSION_TASK_EVIDENCE_COVERAGE_GAP"));
});

test("detects independent review recorded before deliverable submission", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [mission], tasks: [task],
    events: [
      { mission_id: "mission-1", event_type: "mission.evidence.reviewed", created_at: "2026-11-28T10:05:00.000Z" },
      { mission_id: "mission-1", event_type: "mission.deliverables.submitted", created_at: "2026-11-28T10:10:00.000Z" },
      { mission_id: "mission-1", event_type: "mission.awaiting_coo_validation", created_at: "2026-11-28T10:11:00.000Z" }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "MISSION_REVIEW_BEFORE_DELIVERABLE_SUBMISSION"));
});

test("detects COO validation recorded before independent review", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [mission], tasks: [task],
    events: [
      { mission_id: "mission-1", event_type: "mission.deliverables.submitted", created_at: "2026-11-28T10:00:00.000Z" },
      { mission_id: "mission-1", event_type: "mission.awaiting_coo_validation", created_at: "2026-11-28T10:01:00.000Z" },
      { mission_id: "mission-1", event_type: "mission.evidence.reviewed", created_at: "2026-11-28T10:02:00.000Z" }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "MISSION_VALIDATION_BEFORE_INDEPENDENT_REVIEW"));
});

test("accepts a correctly ordered submission-review-validation chain", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [mission], tasks: [task],
    events: [
      { mission_id: "mission-1", event_type: "mission.deliverables.submitted", created_at: "2026-11-28T10:00:00.000Z" },
      { mission_id: "mission-1", event_type: "mission.evidence.reviewed", created_at: "2026-11-28T10:01:00.000Z" },
      { mission_id: "mission-1", event_type: "mission.awaiting_coo_validation", created_at: "2026-11-28T10:02:00.000Z" }
    ]
  });
  assert.equal(report.summary.findingCount, 0);
});

test("does not infer chronology anomalies when legacy events have no timestamps", () => {
  const report = buildCooRunReconciliation({ runs: [run], missions: [mission], tasks: [task], events });
  assert.equal(report.summary.findingCount, 0);
});

test("downgrades chronology anomaly severity when event retrieval is truncated", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [mission], tasks: [task],
    events: [
      { mission_id: "mission-1", event_type: "mission.evidence.reviewed", created_at: "2026-11-28T10:05:00.000Z" },
      { mission_id: "mission-1", event_type: "mission.deliverables.submitted", created_at: "2026-11-28T10:10:00.000Z" }
    ],
    coverage: { eventsTruncated: true }
  });
  assert.equal(report.findings.find(f => f.code === "MISSION_REVIEW_BEFORE_DELIVERABLE_SUBMISSION")?.severity, "medium");
});

test("finding cap is surfaced as partial coverage", () => {
  const orphanTasks = Array.from({ length: 501 }, (_, i) => ({ id: `orphan-${i}`, mission_id: `missing-${i}`, status: "queued" }));
  const report = buildCooRunReconciliation({ runs: [], missions: [], tasks: orphanTasks, events: [] });
  assert.equal(report.summary.findingCount, 500);
  assert.equal(report.coverage.findingsTruncated, true);
  assert.equal(report.coverage.partial, true);
});
