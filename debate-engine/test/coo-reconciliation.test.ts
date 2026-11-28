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
  { mission_id: "mission-1", event_type: "mission.deliverables.submitted", payload: {
    summary: "Synthèse substantielle du travail et de ses résultats vérifiables.",
    analysis: "Analyse détaillée des constats, des hypothèses, des limites et des recommandations.",
    deliverables: ["Livrable concret, documenté et vérifiable pour la mission."],
    taskDeliverables: [{ taskId: "task-1", status: "done", deliverable: "Preuve concrète de réalisation de la tâche.", summary: "Résumé de la tâche." }],
    risks: [], assumptions: []
  } },
  { mission_id: "mission-1", event_type: "mission.evidence.reviewed", payload: {
    reviewerAgentId: "reviewer-agent-1", verdict: "accepted", closureEligible: false, missionId: "mission-1",
    reviewerType: "deterministic_independent_evidence_gate", semanticReviewerType: "independent_ai_semantic_reviewer",
    deterministicGate: { reviewerAgentId: "system:independent-evidence-gate", verdict: "accepted" },
    semanticReview: { reviewerId: "reviewer-agent-1" }
  } }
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

test("finding cap is surfaced as partial coverage", () => {
  const orphanTasks = Array.from({ length: 501 }, (_, i) => ({ id: `orphan-${i}`, mission_id: `missing-${i}`, status: "queued" }));
  const report = buildCooRunReconciliation({ runs: [], missions: [], tasks: orphanTasks, events: [] });
  assert.equal(report.summary.findingCount, 500);
  assert.equal(report.coverage.findingsTruncated, true);
  assert.equal(report.coverage.partial, true);
});


test("detects non-substantive submission payloads", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [mission], tasks: [task],
    events: [
      { ...events[0], payload: { summary: "OK", analysis: "short", deliverables: [] } },
      events[1]
    ]
  });
  assert.ok(report.findings.some(f => f.code === "MISSION_SUBMISSION_EVENT_CONTENT_INCOMPLETE"));
});

test("detects task evidence IDs and completed-task deliverables mismatches in submission payload", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [mission], tasks: [task],
    events: [
      { ...events[0], payload: { ...events[0].payload, taskDeliverables: [
        { taskId: "task-1", status: "done", deliverable: "OK" },
        { taskId: "unexpected-task", status: "done", deliverable: "A concrete but incorrectly linked deliverable." }
      ] } },
      events[1]
    ]
  });
  assert.ok(report.findings.some(f => f.code === "MISSION_SUBMISSION_TASK_EVIDENCE_COVERAGE_GAP"));
});

test("detects invalid reviewer payload, closure eligibility and mission identity mismatch", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [mission], tasks: [task],
    events: [
      events[0],
      { ...events[1], payload: { verdict: "pending", closureEligible: true, missionId: "other-mission", reviewerType: "", semanticReviewerType: "" } }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "MISSION_REVIEW_EVENT_INVALID_VERDICT"));
  assert.ok(report.findings.some(f => f.code === "MISSION_REVIEW_EVENT_REVIEWER_IDENTITY_MISSING"));
  assert.ok(report.findings.some(f => f.code === "MISSION_REVIEW_EVENT_CLOSURE_ELIGIBLE"));
  assert.ok(report.findings.some(f => f.code === "MISSION_REVIEW_EVENT_MISSION_ID_MISMATCH"));
  assert.ok(report.findings.some(f => f.code === "MISSION_REVIEW_EVENT_REVIEWER_METADATA_INCOMPLETE"));
});

test("downgrades event-content anomaly severity when event retrieval is partial", () => {
  const report = buildCooRunReconciliation({
    runs: [run], missions: [mission], tasks: [task],
    events: [
      { ...events[0], payload: { summary: "OK", analysis: "", deliverables: [] } },
      events[1]
    ],
    coverage: { eventsTruncated: true }
  });
  assert.equal(report.findings.find(f => f.code === "MISSION_SUBMISSION_EVENT_CONTENT_INCOMPLETE")?.severity, "medium");
});
