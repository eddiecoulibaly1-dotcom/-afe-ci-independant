import test from "node:test";
import assert from "node:assert/strict";
import { buildCooDataQuality, buildCooMissionIntegrityMetrics, buildCooReportActivity, buildCooReportIdempotencyKey, buildCooDecisionSections, getMissionClosureIntegrityIssue, isMissionClosureVerified, resolveTaskDepartmentId } from "../src/coo-reporting.js";

test("a task inherits the effective department resolved for its mission", () => {
  assert.equal(resolveTaskDepartmentId({}, { effective_department_id: "dept-inferred" }), "dept-inferred");
});

test("explicit task department takes precedence over mission and agent fallbacks", () => {
  assert.equal(resolveTaskDepartmentId({ department_id: "dept-task" }, { effective_department_id: "dept-mission" }, { department_id: "dept-agent" }), "dept-task");
});

test("agent department is the fallback when the task and mission have no effective department", () => {
  assert.equal(resolveTaskDepartmentId({}, null, { department_id: "dept-agent" }), "dept-agent");
});

test("completed mission is verified only with done tasks, evidence, accepted independent review and DG closure decision", () => {
  const result = buildCooDataQuality(
    [
      { id: "verified", status: "completed", effective_department_id: "d1", result: { task_results: [{ taskId: "t1", status: "done", progressPercent: 100, deliverable: "Livrable concret vérifiable de plus de vingt caractères." }], coo_review: { status: "accepted", closureEligible: true, reviewerVerdict: "accepted", decidedBy: "dg-user", decidedAt: "2026-11-30T10:00:00.000Z" } } },
      { id: "no-task", status: "completed", effective_department_id: "d1" },
      { id: "incomplete", status: "completed", effective_department_id: "d2" }
    ],
    [
      { id: "t1", mission_id: "verified", status: "done" },
      { id: "t2", mission_id: "incomplete", status: "done" },
      { id: "t3", mission_id: "incomplete", status: "blocked" }
    ],
    [{ missionCount: 2 }, { missionCount: 1 }]
  );
  assert.equal(result.completedVerifiedMissionCount, 1);
  assert.equal(result.unverifiedCompletedMissionCount, 2);
  assert.deepEqual(result.completedWithoutTasks.map(x => x.id), ["no-task"]);
  assert.deepEqual(result.completedWithIncompleteTasks.map(x => x.id), ["incomplete"]);
});


test("completed missions with done task statuses but missing task deliverables are not verified", () => {
  const result = buildCooDataQuality(
    [{ id: "m-no-evidence", status: "completed", effective_department_id: "d1", result: { task_results: [] } }],
    [{ id: "t-no-evidence", mission_id: "m-no-evidence", status: "done", effective_department_id: "d1" }],
    [{ id: "d1", missionCount: 1, taskCount: 1 }]
  );
  assert.equal(result.completedVerifiedMissionCount, 0);
  assert.equal(result.completedWithoutEvidenceCount, 1);
  assert.deepEqual(result.completedWithoutEvidence.map(x => x.id), ["m-no-evidence"]);
  assert.ok(result.findings.some(x => x.includes("livrables de tâches ne sont pas entièrement enregistrés ou vérifiables")));
});

test("reconciliation detects missing department allocation without treating it as zero activity", () => {
  const result = buildCooDataQuality(
    [
      { id: "assigned", status: "running", effective_department_id: "d1" },
      { id: "unassigned", status: "queued", effective_department_id: null }
    ],
    [],
    [{ id: "d1", missionCount: 1 }]
  );
  assert.equal(result.missionCount, 2);
  assert.equal(result.assignedMissionCount, 1);
  assert.equal(result.unassignedMissionCount, 1);
  assert.equal(result.departmentMissionCount, 1);
  assert.equal(result.findings.length, 1);
});


test("an empty department catalog still flags assigned missions as unknown", () => {
  const result = buildCooDataQuality(
    [
      { id: "assigned", status: "running", effective_department_id: "missing-department" },
      { id: "unassigned", status: "queued", effective_department_id: null }
    ],
    [],
    []
  );
  assert.equal(result.unknownDepartmentMissionCount, 1);
  assert.ok(result.findings.some(x => x.includes("direction absente du référentiel")));
});


test("an empty department catalog flags assigned tasks as unknown, but valid catalog tasks remain clean", () => {
  const unknown = buildCooDataQuality(
    [],
    [{ id: "t-unknown", mission_id: null, status: "todo", effective_department_id: "missing-department" }],
    []
  );
  assert.equal(unknown.unknownDepartmentTaskCount, 1);
  assert.ok(unknown.findings.some(x => x.includes("tâche(s) référencent une direction absente du référentiel")));

  const known = buildCooDataQuality(
    [],
    [{ id: "t-known", mission_id: null, status: "todo", effective_department_id: "d1" }],
    [{ id: "d1", missionCount: 0, taskCount: 1 }]
  );
  assert.equal(known.unknownDepartmentTaskCount, 0);
});

test("reconciliation detects department performance totals that do not match assigned missions", () => {
  const result = buildCooDataQuality(
    [{ id: "m1", status: "running", effective_department_id: "d1" }],
    [],
    [{ missionCount: 2 }]
  );
  assert.ok(result.findings.some(x => x.includes("ventilation des missions par direction")));
});


test("data quality flags tasks that reference missions missing from the portfolio", () => {
  const result = buildCooDataQuality(
    [],
    [{ id: "orphan-task", mission_id: "missing-mission", status: "todo", effective_department_id: null }],
    []
  );
  assert.equal(result.orphanMissionTaskCount, 1);
  assert.ok(result.findings.some(x => x.includes("tâche(s) référencent une mission absente du portefeuille")));
});

test("task totals reconcile between assigned, unassigned and department buckets", () => {
  const result = buildCooDataQuality(
    [{ id: "m1", status: "running", effective_department_id: "d1" }],
    [
      { id: "t1", mission_id: "m1", status: "done", effective_department_id: "d1" },
      { id: "t2", mission_id: null, status: "todo", effective_department_id: null }
    ],
    [{ id: "d1", missionCount: 1, taskCount: 1 }]
  );
  assert.equal(result.taskCount, 2);
  assert.equal(result.assignedTaskCount, 1);
  assert.equal(result.unassignedTaskCount, 1);
  assert.equal(result.departmentTaskCount, 1);
  assert.equal(result.findings.length, 0);
});

test("task reconciliation detects a task assigned to a different department than its mission", () => {
  const result = buildCooDataQuality(
    [{ id: "m1", status: "running", effective_department_id: "d1" }],
    [{ id: "t1", mission_id: "m1", status: "in_progress", effective_department_id: "d2" }],
    [{ missionCount: 1, taskCount: 1 }]
  );
  assert.equal(result.taskDepartmentMismatchCount, 1);
  assert.ok(result.findings.some(x => x.includes("direction différente de celle de leur mission")));
});

test("blank legacy task department falls back to the mission's effective department", () => {
  assert.equal(resolveTaskDepartmentId({ department_id: "" }, { effective_department_id: "d-effective" }), "d-effective");
});


test("report activity counts only records created inside the declared period", () => {
  const activity = buildCooReportActivity(
    [
      { created_at: "2026-11-06T21:54:47.000Z" },
      { created_at: "2026-11-06T21:54:48.000Z" },
      { created_at: "2026-11-07T21:54:48.000Z" },
      { created_at: "2026-11-07T21:54:49.000Z" },
      { created_at: null }
    ],
    [
      { created_at: "2026-11-06T22:00:00.000Z" },
      { created_at: "2026-11-07T10:00:00.000Z" },
      { created_at: "2026-11-08T00:00:00.000Z" }
    ],
    "2026-11-06T21:54:48.000Z",
    "2026-11-07T21:54:48.000Z"
  );
  assert.deepEqual(activity, { missionsCreated: 2, tasksCreated: 2 });
});

test("report idempotency distinguishes different windows on the same calendar dates", () => {
  const first = buildCooReportIdempotencyKey(
    "ad_hoc",
    "2026-11-06T08:00:00.000Z",
    "2026-11-07T08:00:00.000Z"
  );
  const second = buildCooReportIdempotencyKey(
    "ad_hoc",
    "2026-11-06T12:00:00.000Z",
    "2026-11-07T12:00:00.000Z"
  );
  assert.notEqual(first, second);
  assert.match(first, /^ad_hoc:v5:/);
  assert.equal(first, buildCooReportIdempotencyKey(
    "ad_hoc",
    "2026-11-06T08:00:00.000Z",
    "2026-11-07T08:00:00.000Z"
  ));
});


test("reconciliation identifies missions assigned to department IDs absent from the active workspace catalog", () => {
  const result = buildCooDataQuality(
    [
      { id: "known", status: "running", effective_department_id: "d1" },
      { id: "orphan-a", status: "running", effective_department_id: "deleted-dept" },
      { id: "orphan-b", status: "completed", effective_department_id: "deleted-dept" }
    ],
    [],
    [{ id: "d1", missionCount: 1, taskCount: 0 }]
  );
  assert.equal(result.missionCount, 3);
  assert.equal(result.assignedMissionCount, 3);
  assert.equal(result.departmentMissionCount, 1);
  assert.equal(result.unknownDepartmentMissionCount, 2);
  assert.ok(result.findings.some(x => x.includes("direction absente du référentiel")));
});



test("decision report includes mission-level summary, analysis, deliverables and task evidence without fabricating projections", () => {
  const report = buildCooDecisionSections(
    [{
      id: "mission-1", status: "completed", title: "Étude de faisabilité", department_name: "Direction financière",
      result: {
        summary: "Résumé de l'étude et de ses principales conclusions.",
        analysis: "Analyse détaillée des hypothèses et risques financiers.",
        deliverables: ["Note finale de faisabilité avec limites explicites."],
        task_results: [
          { taskId: "task-1", status: "done", progressPercent: 100, deliverable: "Prévision de trésorerie : encaissements et décaissements estimés sur trois mois, sous hypothèses." },
          { taskId: "task-2", status: "done", progressPercent: 100, deliverable: "Projection prudente et scénario optimiste, hypothèses de volume à confirmer." }
        ]
      }
    }],
    [{ id: "task-1", mission_id: "mission-1", status: "done" }, { id: "task-2", mission_id: "mission-1", status: "done" }]
  );
  assert.equal(report.analysisPerformed.length, 5);
  assert.ok(report.cashflow.length >= 1);
  assert.ok(report.projections.length >= 1);
  assert.equal(report.cashflowPlan.structuredPlanValidated, false);
  assert.equal(report.projectionPlan.validated, false);
  assert.equal(report.decisionReadiness.status, "incomplete");
  assert.ok(report.riskZones.reportedRisks.length >= 1);
  assert.ok(report.riskZones.reportedRisks.every(x => x.requiresValidation));
  assert.ok(report.cashflowPlan.requiredInputs.some(x => x.includes("Solde de trésorerie initial")));
  assert.ok(report.projectionPlan.requiredInputs.some(x => x.includes("Scénarios prudent")));
});

test("decision report clearly identifies missing finance and projections and highlights risk signals", () => {
  const report = buildCooDecisionSections(
    [{ id: "mission-2", status: "running", title: "Mission opérationnelle", result: { analysis: "Analyse des options opérationnelles sans données chiffrées." } }],
    [
      { id: "blocked-1", mission_id: "mission-2", status: "blocked", title: "Accès aux données", blocked_reason: "Accès fournisseur non reçu", department_name: "Direction opérations" },
      { id: "late-1", mission_id: "mission-2", status: "todo", title: "Échéance dépassée", due_at: "2020-01-01T00:00:00.000Z" }
    ],
    [{ id: "approval-1", mission_id: "mission-2", action_key: "approve-budget", risk_level: "high" }],
    [{ severity: "critical", title: "Blocage critique", description: "Dépendance majeure" }],
    [{ id: "mission-2", title: "Mission opérationnelle", status: "running", department_name: "Direction opérations" }]
  );
  assert.equal(report.cashflow.length, 0);
  assert.equal(report.projections.length, 0);
  assert.equal(report.cashflowPlan.status, "missing");
  assert.equal(report.projectionPlan.status, "missing");
  assert.equal(report.riskZones.blockedTasks.length, 1);
  assert.equal(report.riskZones.overdueTasks.length, 1);
  assert.equal(report.riskZones.alerts.length, 1);
  assert.equal(report.decisionReadiness.pendingHumanApprovalCount, 1);
  assert.equal(report.decisionReadiness.criticalAlertCount, 1);
  assert.equal(report.decisionReadiness.status, "incomplete");
  assert.ok(report.recommendations.some(x => x.includes("plan de trésorerie chiffré")));
});

test("decision report readiness is never certified from narrative financial and projection mentions alone", () => {
  const report = buildCooDecisionSections(
    [{ id: "mission-3", status: "running", title: "Mission narrative", result: { deliverables: ["Budget indicatif et prévisionnel; scénarios envisagés, sans rapprochement chiffré ni validation."] } }],
    []
  );
  assert.ok(report.cashflow.length > 0);
  assert.ok(report.projections.length > 0);
  assert.equal(report.cashflowPlan.structuredPlanValidated, false);
  assert.equal(report.projectionPlan.validated, false);
  assert.equal(report.decisionReadiness.status, "incomplete");
});

test("decision report evidence de-duplicates identical source text within the same mission", () => {
  const report = buildCooDecisionSections(
    [{ id: "mission-4", status: "running", title: "Mission duplicata", result: { summary: "Même contenu.", deliverables: ["Même contenu."] } }],
    []
  );
  assert.equal(report.analysisPerformed.length, 1);
});


test("task progress reports zero completion explicitly and counts cancelled tasks outside the active denominator", () => {
  const result = buildCooDataQuality(
    [{ id: "completed-without-task", status: "completed" }],
    [
      { id: "open-1", mission_id: null, status: "todo" },
      { id: "open-2", mission_id: null, status: "in_progress" },
      { id: "cancelled-1", mission_id: null, status: "cancelled" }
    ],
    []
  );
  assert.equal(result.taskCount, 3);
  assert.equal(result.completedTaskCount, 0);
  assert.equal(result.openTaskCount, 2);
  assert.equal(result.cancelledTaskCount, 1);
  assert.equal(result.taskCompletionRate, 0);
  assert.ok(result.findings.some(x => x.includes("Aucune tâche opérationnelle achevée") && x.includes("2 tâche(s) active(s) restent ouvertes") && x.includes("0 %")));
});

test("mission closure integrity requires tasks, complete deliverables, independent review and DG closure decision", () => {
  const noTasks = { id: "m-no-tasks", status: "completed" };
  const unfinished = { id: "m-open", status: "completed", result: { task_results: [] } };
  const evidenceMissing = { id: "m-no-evidence", status: "completed", result: { task_results: [] } };
  const missingReview = { id: "m-no-review", status: "completed", result: { task_results: [{ taskId: "t1", status: "done", progressPercent: 100, deliverable: "Livrable opérationnel vérifiable avec preuve complète." }] } };
  const reviewedPendingDecision = { id: "m-reviewed", status: "completed", result: { task_results: [{ taskId: "t1", status: "done", progressPercent: 100, deliverable: "Livrable opérationnel vérifiable avec preuve complète." }], coo_review: { status: "pending", closureEligible: false, independentReview: { verdict: "accepted", reviewerAgentId: "reviewer-a", submittingAgentId: "executor-a", reviewedAt: "2026-11-30T10:00:00.000Z", closureEligible: false } } } };
  const accepted = { id: "m-verified", status: "completed", result: { task_results: [{ taskId: "t1", status: "done", progressPercent: 100, deliverable: "Livrable opérationnel vérifiable avec preuve complète." }], coo_review: { status: "accepted", closureEligible: true, reviewerVerdict: "accepted", decidedBy: "dg-user", decidedAt: "2026-11-30T10:10:00.000Z" } } };
  const oneDone = [{ id: "t1", mission_id: "m-no-review", status: "done" }];
  assert.equal(getMissionClosureIntegrityIssue(noTasks, []), "no_tasks");
  assert.equal(getMissionClosureIntegrityIssue(unfinished, [{ id: "t-open", mission_id: "m-open", status: "todo" }]), "incomplete_tasks");
  assert.equal(getMissionClosureIntegrityIssue(evidenceMissing, [{ id: "t-done", mission_id: "m-no-evidence", status: "done" }]), "missing_evidence");
  assert.equal(getMissionClosureIntegrityIssue(missingReview, oneDone), "missing_review");
  assert.equal(getMissionClosureIntegrityIssue(reviewedPendingDecision, [{ id: "t1", mission_id: "m-reviewed", status: "done" }]), "missing_coo_decision");
  assert.equal(getMissionClosureIntegrityIssue(accepted, [{ id: "t1", mission_id: "m-verified", status: "done" }]), null);
  assert.equal(isMissionClosureVerified(accepted, [{ id: "t1", mission_id: "m-verified", status: "done" }]), true);
  assert.equal(isMissionClosureVerified({ ...accepted, result: { ...accepted.result, coo_review: { ...accepted.result.coo_review, decidedAt: "invalid" } } }, [{ id: "t1", mission_id: "m-verified", status: "done" }]), false);
});

test("decision report exposes task progress and unverified completed missions as risk signals", () => {
  const report = buildCooDecisionSections(
    [
      { id: "m-no-tasks", status: "completed", title: "Clôture sans tâches" },
      { id: "m-open-tasks", status: "completed", title: "Clôture avec tâches ouvertes", result: { task_results: [] } }
    ],
    [
      { id: "t-open-1", mission_id: "m-open-tasks", status: "todo" },
      { id: "t-open-2", mission_id: "m-open-tasks", status: "in_progress" }
    ]
  );
  assert.deepEqual(report.riskZones.taskProgress, { totalTaskCount: 2, activeTaskCount: 2, completedTaskCount: 0, openTaskCount: 2, cancelledTaskCount: 0, completionRate: 0, taskEvidenceCompletenessRate: null, deliverableVerificationRate: null, verifiedTaskDeliverableCount: 0 });
  assert.equal(report.riskZones.unverifiedCompletedMissions.length, 2);
  assert.equal(report.decisionReadiness.unverifiedCompletedMissionCount, 2);
  assert.equal(report.decisionReadiness.taskCompletionRate, 0);
  assert.equal(report.decisionReadiness.status, "incomplete");
});

test("mission integrity metrics separate administrative closure, task progress, evidence completeness and reviewed deliverables", () => {
  const verified = { id: "m-verified", status: "completed", result: {
    task_results: [{ taskId: "t-verified", status: "done", progressPercent: 100, deliverable: "Livrable concret et suffisamment détaillé pour une revue indépendante." }],
    coo_review: { status: "accepted", closureEligible: true, reviewerVerdict: "accepted", decidedBy: "dg-user", decidedAt: "2026-11-30T10:00:00.000Z" }
  } };
  const completedUnverified = { id: "m-unverified", status: "completed", result: {
    task_results: [{ taskId: "t-unverified", status: "done", progressPercent: 100, deliverable: "Livrable concret et suffisamment détaillé pour une revue indépendante." }]
  } };
  const active = { id: "m-active", status: "running" };
  const tasks = [
    { id: "t-verified", mission_id: "m-verified", status: "done" },
    { id: "t-unverified", mission_id: "m-unverified", status: "done" },
    { id: "t-open", mission_id: "m-active", status: "todo" },
    { id: "t-cancelled", mission_id: "m-active", status: "cancelled" }
  ];
  const metrics = buildCooMissionIntegrityMetrics([verified, completedUnverified, active], tasks);
  assert.equal(metrics.totalMissionCount, 3);
  assert.equal(metrics.administrativeCompletedMissionCount, 2);
  assert.equal(metrics.administrativeMissionClosureRate, 67);
  assert.equal(metrics.verifiedCompletedMissionCount, 1);
  assert.equal(metrics.unverifiedCompletedMissionCount, 1);
  assert.equal(metrics.verifiedOperationalCompletionRate, 33);
  assert.equal(metrics.completedMissionVerificationRate, 50);
  assert.equal(metrics.totalTaskCount, 4);
  assert.equal(metrics.activeTaskCount, 3);
  assert.equal(metrics.completedTaskCount, 2);
  assert.equal(metrics.openTaskCount, 1);
  assert.equal(metrics.cancelledTaskCount, 1);
  assert.equal(metrics.taskCompletionRate, 67);
  assert.equal(metrics.taskEvidenceCompleteCount, 2);
  assert.equal(metrics.taskEvidenceCompletenessRate, 100);
  assert.equal(metrics.verifiedTaskDeliverableCount, 1);
  assert.equal(metrics.deliverableVerificationRate, 50);
});

test("integrity KPI denominators are non-calculable for empty portfolios and completed-task sets", () => {
  const metrics = buildCooMissionIntegrityMetrics([], []);
  assert.equal(metrics.administrativeMissionClosureRate, null);
  assert.equal(metrics.verifiedOperationalCompletionRate, null);
  assert.equal(metrics.completedMissionVerificationRate, null);
  assert.equal(metrics.taskCompletionRate, null);
  assert.equal(metrics.taskEvidenceCompletenessRate, null);
  assert.equal(metrics.deliverableVerificationRate, null);
});
