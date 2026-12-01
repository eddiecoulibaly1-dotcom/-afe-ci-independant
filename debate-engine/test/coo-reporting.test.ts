import test from "node:test";
import assert from "node:assert/strict";
import { buildCooDataQuality, buildCooReportActivity, buildCooReportIdempotencyKey, buildCooDecisionSections, resolveTaskDepartmentId, getCooCertificationReasonLabel, reconcileCooCertificationReportSnapshot } from "../src/coo-reporting.js";

test("a task inherits the effective department resolved for its mission", () => {
  assert.equal(resolveTaskDepartmentId({}, { effective_department_id: "dept-inferred" }), "dept-inferred");
});

test("explicit task department takes precedence over mission and agent fallbacks", () => {
  assert.equal(resolveTaskDepartmentId({ department_id: "dept-task" }, { effective_department_id: "dept-mission" }, { department_id: "dept-agent" }), "dept-task");
});

test("agent department is the fallback when the task and mission have no effective department", () => {
  assert.equal(resolveTaskDepartmentId({}, null, { department_id: "dept-agent" }), "dept-agent");
});

test("completed mission is verified only when it has at least one task and every task is done", () => {
  const result = buildCooDataQuality(
    [
      { id: "verified", status: "completed", effective_department_id: "d1", result: { task_results: [{ taskId: "t1", status: "done", progressPercent: 100, deliverable: "Livrable concret vérifiable de plus de vingt caractères." }] } },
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
  assert.match(first, /^ad_hoc:v3:/);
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


test("E14.33: duplicate mission, task and department rows are surfaced as data-integrity findings", () => {
  const missions = [
    { id: "mission-dup", status: "running", effective_department_id: "dept-dup" },
    { id: "mission-dup", status: "queued", effective_department_id: "dept-dup" },
    { id: "mission-dup", status: "completed", effective_department_id: "dept-dup" },
  ];
  const tasks = [
    { id: "task-dup", mission_id: "mission-dup", status: "done", effective_department_id: "dept-dup" },
    { id: "task-dup", mission_id: "mission-dup", status: "done", effective_department_id: "dept-dup" },
    { id: "task-other", mission_id: "mission-dup", status: "todo", effective_department_id: "dept-dup" },
  ];
  const departments = [
    { id: "dept-dup", missionCount: 3, taskCount: 3 },
    { id: "dept-dup", missionCount: 3, taskCount: 3 },
  ];
  const result = buildCooDataQuality(missions, tasks, departments);
  assert.equal(result.duplicateMissionIdCount, 2);
  assert.equal(result.duplicateTaskIdCount, 1);
  assert.equal(result.duplicateDepartmentIdCount, 1);
  assert.ok(result.findings.some(message => message.includes("mission dupliquée")));
  assert.ok(result.findings.some(message => message.includes("tâche dupliquée")));
  assert.ok(result.findings.some(message => message.includes("direction dupliquée")));
});

test("E14.33: duplicate counts ignore blank IDs and clean datasets report zero duplicates", () => {
  const result = buildCooDataQuality(
    [{ id: "m1", status: "running", effective_department_id: "d1" }, { id: "", status: "queued", effective_department_id: null }],
    [{ id: "t1", mission_id: "m1", status: "todo", effective_department_id: "d1" }, { id: "", mission_id: null, status: "todo", effective_department_id: null }],
    [{ id: "d1", missionCount: 1, taskCount: 1 }],
  );
  assert.equal(result.duplicateMissionIdCount, 0);
  assert.equal(result.duplicateTaskIdCount, 0);
  assert.equal(result.duplicateDepartmentIdCount, 0);
});


test("E14.34: completed mission verification requires exact task evidence cardinality and quality", () => {
  const tasks = [
    { id: "task-e14-34-a", mission_id: "mission-e14-34", status: "done", effective_department_id: null },
    { id: "task-e14-34-b", mission_id: "mission-e14-34", status: "done", effective_department_id: null },
  ];
  const evidence = (taskId: string, deliverable = "Livrable concret, détaillé et vérifiable de plus de vingt caractères.") => ({
    taskId, status: "done", progressPercent: 100, deliverable,
  });
  const validEvidence = [evidence("task-e14-34-a"), evidence("task-e14-34-b")];
  const cases = [
    { name: "exact task-result set", taskResults: validEvidence, verified: 1 },
    { name: "missing task-result row", taskResults: [validEvidence[0]], verified: 0 },
    { name: "extra unknown task-result id", taskResults: [validEvidence[0], evidence("task-extra")], verified: 0 },
    { name: "duplicate task-result id", taskResults: [validEvidence[0], evidence("task-e14-34-a")], verified: 0 },
    { name: "progress below 100", taskResults: [validEvidence[0], { ...validEvidence[1], progressPercent: 99 }], verified: 0 },
    { name: "short deliverable", taskResults: [validEvidence[0], evidence("task-e14-34-b", "Too short")], verified: 0 },
    { name: "task result status is not done", taskResults: [validEvidence[0], { ...validEvidence[1], status: "in_progress" }], verified: 0 },
  ];
  for (const scenario of cases) {
    const mission = {
      id: "mission-e14-34", status: "completed", effective_department_id: null,
      result: { summary: "Mission report", analysis: "Analysis", deliverables: [], task_results: scenario.taskResults },
    };
    const result = buildCooDataQuality([mission], tasks, []);
    assert.equal(result.completedVerifiedMissionCount, scenario.verified, scenario.name);
    if (scenario.name === "task result status is not done") {
      assert.equal(result.completedTaskStatusMismatchCount, 1, scenario.name);
      assert.equal(result.completedWithoutEvidenceCount, 0, scenario.name);
    } else {
      assert.equal(result.completedTaskStatusMismatchCount, 0, scenario.name);
      assert.equal(result.completedWithoutEvidenceCount, scenario.verified ? 0 : 1, scenario.name);
    }
    assert.equal(result.completedUnverifiedMissionCount, scenario.verified ? 0 : 1, scenario.name);
  }
});


test("E14.35: duplicate mission IDs block individual completed-mission certification without false evidence gaps", () => {
  const missionResult = {
    summary: "Rapport de mission complet.",
    task_results: [{ taskId: "task-e14-35", status: "done", progressPercent: 100, deliverable: "Livrable concret, détaillé et vérifiable de plus de vingt caractères." }],
  };
  const missions = [
    { id: "mission-e14-35", status: "completed", title: "Mission A", effective_department_id: null, result: missionResult },
    { id: " mission-e14-35 ", status: "completed", title: "Mission B", effective_department_id: null, result: missionResult },
  ];
  const tasks = [{ id: "task-e14-35", mission_id: "mission-e14-35", status: "done", effective_department_id: null }];
  const result = buildCooDataQuality(missions, tasks, []);
  assert.equal(result.duplicateMissionIdCount, 1);
  assert.equal(result.completedVerifiedMissionCount, 0);
  assert.equal(result.completedAmbiguousMissionCount, 2);
  assert.equal(result.completedUnidentifiedMissionCount, 0);
  assert.equal(result.completedWithoutEvidenceCount, 0);
  assert.equal(result.completedWithoutTasks.length, 0);
  assert.equal(result.completedWithIncompleteTasks.length, 0);
  assert.equal(result.completedAmbiguousMissions.length, 2);
  assert.equal(result.completedUnverifiedMissionCount, 2);
  assert.ok(result.findings.some(message => message.includes("certification individuelle suspendue")));
});

test("E14.35: a completed row with an ID duplicated by a non-completed mission is also blocked", () => {
  const result = buildCooDataQuality(
    [
      { id: "mission-shared", status: "completed", result: { task_results: [{ taskId: "t-shared", status: "done", progressPercent: 100, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." }] } },
      { id: "mission-shared", status: "running" },
    ],
    [{ id: "t-shared", mission_id: "mission-shared", status: "done" }],
    []
  );
  assert.equal(result.completedVerifiedMissionCount, 0);
  assert.equal(result.completedAmbiguousMissionCount, 1);
  assert.equal(result.completedWithoutEvidenceCount, 0);
  assert.equal(result.completedWithoutTasks.length, 0);
  assert.equal(result.completedAmbiguousMissions.length, 1);
});

test("E14.35: unique mission IDs remain certifiable and missing completed IDs are separately blocked", () => {
  const result = buildCooDataQuality(
    [
      { id: "mission-unique", status: "completed", result: { task_results: [{ taskId: "t-unique", status: "done", progressPercent: 100, deliverable: "Livrable unique, concret et vérifiable avec contenu détaillé." }] } },
      { id: "", status: "completed", result: { task_results: [] } },
    ],
    [{ id: "t-unique", mission_id: "mission-unique", status: "done" }],
    []
  );
  assert.equal(result.completedVerifiedMissionCount, 1);
  assert.equal(result.completedAmbiguousMissionCount, 0);
  assert.equal(result.completedUnidentifiedMissionCount, 1);
  assert.equal(result.completedUnverifiedMissionCount, 1);
  assert.equal(result.completedWithoutEvidenceCount, 0);
  assert.equal(result.completedWithoutTasks.length, 0);
  assert.ok(result.findings.some(message => message.includes("sans identifiant")));
});


test("E14.36: duplicate task registry IDs suspend completed-mission certification without false deliverable gaps", () => {
  const mission = {
    id: "mission-e14-36-duplicate", status: "completed",
    result: { task_results: [
      { taskId: "task-duplicate", status: "done", progressPercent: 100, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." },
      { taskId: "task-extra", status: "done", progressPercent: 100, deliverable: "Livrable additionnel complet et vérifiable sur plus de vingt caractères." },
    ] },
  };
  const result = buildCooDataQuality(
    [mission],
    [
      { id: "task-duplicate", mission_id: mission.id, status: "done" },
      { id: "task-duplicate", mission_id: mission.id, status: "done" },
    ],
    []
  );
  assert.equal(result.completedVerifiedMissionCount, 0);
  assert.equal(result.completedTaskIdentityIssueCount, 1);
  assert.equal(result.completedUnverifiedMissionCount, 1);
  assert.equal(result.completedWithoutEvidenceCount, 0);
  assert.equal(result.completedWithoutTasks.length, 0);
  assert.equal(result.completedWithIncompleteTasks.length, 0);
  assert.equal(result.completedTaskIdentityIssues.length, 1);
  assert.ok(result.findings.some(message => message.includes("identifiants de tâche dupliqués ou manquants")));
});

test("E14.36: blank task IDs are blocked and duplicate task IDs across missions invalidate linked certification", () => {
  const blankId = buildCooDataQuality(
    [{ id: "mission-e14-36-blank", status: "completed", result: { task_results: [{ taskId: "task-valid", status: "done", progressPercent: 100, deliverable: "Livrable complet et vérifiable sur plus de vingt caractères." }] } }],
    [
      { id: "", mission_id: "mission-e14-36-blank", status: "done" },
      { id: "task-valid", mission_id: "mission-e14-36-blank", status: "done" },
    ],
    []
  );
  assert.equal(blankId.completedVerifiedMissionCount, 0);
  assert.equal(blankId.completedTaskIdentityIssueCount, 1);
  assert.equal(blankId.completedUnverifiedMissionCount, 1);

  const crossMissionDuplicate = buildCooDataQuality(
    [
      { id: "mission-e14-36-a", status: "completed", result: { task_results: [{ taskId: "task-shared", status: "done", progressPercent: 100, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." }] } },
      { id: "mission-e14-36-b", status: "running" },
    ],
    [
      { id: "task-shared", mission_id: "mission-e14-36-a", status: "done" },
      { id: "task-shared", mission_id: "mission-e14-36-b", status: "todo" },
    ],
    []
  );
  assert.equal(crossMissionDuplicate.completedVerifiedMissionCount, 0);
  assert.equal(crossMissionDuplicate.completedTaskIdentityIssueCount, 1);
  assert.equal(crossMissionDuplicate.completedUnverifiedMissionCount, 1);
});

test("E14.36: unique task IDs preserve valid completed-mission certification", () => {
  const result = buildCooDataQuality(
    [{ id: "mission-e14-36-valid", status: "completed", result: { task_results: [
      { taskId: "task-e14-36-1", status: "done", progressPercent: 100, deliverable: "Livrable numéro un complet et vérifiable sur plus de vingt caractères." },
      { taskId: "task-e14-36-2", status: "done", progressPercent: 100, deliverable: "Livrable numéro deux complet et vérifiable sur plus de vingt caractères." },
    ] } }],
    [
      { id: "task-e14-36-1", mission_id: "mission-e14-36-valid", status: "done" },
      { id: "task-e14-36-2", mission_id: "mission-e14-36-valid", status: "done" },
    ],
    []
  );
  assert.equal(result.completedVerifiedMissionCount, 1);
  assert.equal(result.completedTaskIdentityIssueCount, 0);
  assert.equal(result.completedUnverifiedMissionCount, 0);
});


test("E14.37: completed-mission certification matrix partitions every completed row exactly once", () => {
  const validEvidence = (taskId: string, deliverable = "Livrable concret, détaillé et vérifiable sur plus de vingt caractères.") => ({
    taskId, status: "done", progressPercent: 100, deliverable,
  });
  const missions = [
    { id: "mission-e14-37-verified", status: "completed", title: "Verified", result: { task_results: [validEvidence("task-verified")] } },
    { id: "mission-e14-37-no-tasks", status: "completed", title: "No tasks" },
    { id: "mission-e14-37-incomplete", status: "completed", title: "Incomplete task", result: { task_results: [{ taskId: "task-incomplete", status: "in_progress", progressPercent: 0, deliverable: "" }] } },
    { id: "mission-e14-37-no-evidence", status: "completed", title: "Missing evidence", result: { task_results: [] } },
    { id: "mission-e14-37-ambiguous", status: "completed", title: "Ambiguous A", result: { task_results: [validEvidence("task-ambiguous")] } },
    { id: "mission-e14-37-ambiguous", status: "completed", title: "Ambiguous B", result: { task_results: [validEvidence("task-ambiguous")] } },
    { id: "", status: "completed", title: "Missing mission ID" },
    { id: "mission-e14-37-task-id", status: "completed", title: "Ambiguous task ID", result: { task_results: [validEvidence("task-duplicate"), validEvidence("task-extra")] } },
  ];
  const tasks = [
    { id: "task-verified", mission_id: "mission-e14-37-verified", status: "done" },
    { id: "task-incomplete", mission_id: "mission-e14-37-incomplete", status: "in_progress" },
    { id: "task-no-evidence", mission_id: "mission-e14-37-no-evidence", status: "done" },
    { id: "task-ambiguous", mission_id: "mission-e14-37-ambiguous", status: "done" },
    { id: "task-duplicate", mission_id: "mission-e14-37-task-id", status: "done" },
    { id: "task-duplicate", mission_id: "mission-e14-37-task-id", status: "done" },
  ];
  const result = buildCooDataQuality(missions, tasks, []);
  assert.equal(result.completedCertificationMatrix.length, 8);
  assert.equal(result.completedCertificationSummary.completedMissionCount, 8);
  assert.equal(result.completedCertificationSummary.verifiedMissionCount, 1);
  assert.equal(result.completedCertificationSummary.unverifiedMissionCount, 7);
  assert.deepEqual(result.completedCertificationSummary.reasonCounts, {
    verified: 1,
    no_tasks: 1,
    tasks_incomplete: 1,
    task_evidence_missing_or_mismatched: 1,
    mission_id_ambiguous: 2,
    mission_id_missing: 1,
    task_id_ambiguous: 1,
  });
  assert.equal(result.completedVerifiedMissions.length, 1);
  assert.equal(result.completedVerifiedMissions[0].id, "mission-e14-37-verified");
  assert.equal(result.completedVerifiedMissionCount + result.completedUnverifiedMissionCount, missions.filter(m => m.status === "completed").length);
  assert.deepEqual(result.completedCertificationMatrix.map(row => row.id), [...result.completedCertificationMatrix.map(row => row.id)].sort((a, b) => a.localeCompare(b)));
  assert.ok(result.completedCertificationMatrix.every(row => row.status === (row.reasonCode === "verified" ? "verified" : "unverified")));
});


test("E14.38: completed mission certification reports blocked, failed, cancelled and other incomplete task states separately", () => {
  const mission = (id: string, taskId: string, taskStatus: string) => ({
    id, status: "completed",
    result: { task_results: [{ taskId, status: taskStatus, progressPercent: taskStatus === "done" ? 100 : 0, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." }] },
  });
  const missions = [
    mission("mission-e14-38-blocked", "task-blocked", "blocked"),
    mission("mission-e14-38-failed", "task-failed", "failed"),
    mission("mission-e14-38-cancelled", "task-cancelled", "cancelled"),
    mission("mission-e14-38-incomplete", "task-incomplete", "in_progress"),
    mission("mission-e14-38-verified", "task-verified", "done"),
  ];
  const tasks = [
    { id: "task-blocked", mission_id: "mission-e14-38-blocked", status: "blocked" },
    { id: "task-failed", mission_id: "mission-e14-38-failed", status: "failed" },
    { id: "task-cancelled", mission_id: "mission-e14-38-cancelled", status: "cancelled" },
    { id: "task-incomplete", mission_id: "mission-e14-38-incomplete", status: "in_progress" },
    { id: "task-verified", mission_id: "mission-e14-38-verified", status: "done" },
  ];
  const result = buildCooDataQuality(missions, tasks, []);
  assert.equal(result.completedVerifiedMissionCount, 1);
  assert.equal(result.completedUnverifiedMissionCount, 4);
  assert.equal(result.completedWithBlockedTasks.length, 1);
  assert.equal(result.completedWithFailedTasks.length, 1);
  assert.equal(result.completedWithCancelledTasks.length, 1);
  assert.equal(result.completedWithIncompleteTasks.length, 4);
  assert.deepEqual(result.completedCertificationSummary.reasonCounts, {
    verified: 1,
    tasks_blocked: 1,
    tasks_failed: 1,
    tasks_cancelled: 1,
    tasks_incomplete: 1,
  });
  assert.ok(result.findings.some(message => message.includes("tâches bloquées")));
  assert.ok(result.findings.some(message => message.includes("tâches en échec")));
  assert.ok(result.findings.some(message => message.includes("tâches annulées")));
});


test("E14.39: certification matrix reconciliation validates totals, reason counts and verified mission list", () => {
  const mission = {
    id: "mission-e14-39", status: "completed",
    result: { task_results: [{ taskId: "task-e14-39", status: "done", progressPercent: 100, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." }] },
  };
  const result = buildCooDataQuality(
    [mission],
    [{ id: "task-e14-39", mission_id: mission.id, status: "done" }],
    []
  );
  assert.equal(result.completedCertificationReasonCountTotal, 1);
  assert.deepEqual(result.completedCertificationReconciliation, {
    matrixMatchesCompletedCount: true,
    reasonCountsMatch: true,
    verifiedCountMatches: true,
    unverifiedCountMatches: true,
    verifiedListMatches: true,
    isConsistent: true,
  });
  assert.equal(result.completedCertificationSummary.completedMissionCount, 1);
  assert.equal(result.completedCertificationSummary.verifiedMissionCount, 1);
  assert.equal(result.completedCertificationSummary.unverifiedMissionCount, 0);
});


test("E14.40: unknown and blank task statuses fail closed with a dedicated reason code", () => {
  const missions = [
    { id: "mission-e14-40-unknown", status: "completed", result: { task_results: [{ taskId: "task-unknown", status: "done", progressPercent: 100, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." }] } },
    { id: "mission-e14-40-blank", status: "completed", result: { task_results: [{ taskId: "task-blank", status: "done", progressPercent: 100, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." }] } },
    { id: "mission-e14-40-valid", status: "completed", result: { task_results: [{ taskId: "task-valid", status: "done", progressPercent: 100, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." }] } },
  ];
  const tasks = [
    { id: "task-unknown", mission_id: "mission-e14-40-unknown", status: "mystery" },
    { id: "task-blank", mission_id: "mission-e14-40-blank", status: "" },
    { id: "task-valid", mission_id: "mission-e14-40-valid", status: "done" },
  ];
  const result = buildCooDataQuality(missions, tasks, []);
  assert.equal(result.completedVerifiedMissionCount, 1);
  assert.equal(result.completedUnverifiedMissionCount, 2);
  assert.equal(result.completedWithInvalidTaskStatus.length, 2);
  assert.deepEqual(result.completedCertificationSummary.reasonCounts, {
    tasks_status_invalid: 2,
    verified: 1,
  });
  assert.ok(result.findings.some(message => message.includes("statut de tâche inconnu ou malformé")));
});


test("E14.41: registered and task-result statuses must reconcile for completed mission certification", () => {
  const mismatched = buildCooDataQuality(
    [{ id: "mission-e14-41-mismatch", status: "completed", result: { task_results: [{ taskId: "task-e14-41-mismatch", status: "failed", progressPercent: 0, deliverable: "" }] } }],
    [{ id: "task-e14-41-mismatch", mission_id: "mission-e14-41-mismatch", status: "done" }],
    []
  );
  assert.equal(mismatched.completedVerifiedMissionCount, 0);
  assert.equal(mismatched.completedTaskStatusMismatchCount, 1);
  assert.equal(mismatched.completedUnverifiedMissionCount, 1);
  assert.equal(mismatched.completedWithoutEvidenceCount, 0);
  assert.equal(mismatched.completedTaskStatusMismatches.length, 1);
  assert.equal(mismatched.completedCertificationSummary.reasonCounts.tasks_status_mismatch, 1);
  assert.ok(mismatched.findings.some(message => message.includes("contradiction entre le statut de tâche enregistré et le statut de preuve")));

  const invalidResultStatus = buildCooDataQuality(
    [{ id: "mission-e14-41-invalid-result", status: "completed", result: { task_results: [{ taskId: "task-e14-41-invalid-result", status: "unknown", progressPercent: 100, deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères." }] } }],
    [{ id: "task-e14-41-invalid-result", mission_id: "mission-e14-41-invalid-result", status: "done" }],
    []
  );
  assert.equal(invalidResultStatus.completedVerifiedMissionCount, 0);
  assert.equal(invalidResultStatus.completedInvalidTaskResultStatusCount, 1);
  assert.equal(invalidResultStatus.completedUnverifiedMissionCount, 1);
  assert.equal(invalidResultStatus.completedWithInvalidTaskResultStatus.length, 1);
  assert.equal(invalidResultStatus.completedCertificationSummary.reasonCounts.task_result_status_invalid, 1);
});

test("E14.41: consistent non-done task status remains classified as blocked rather than mismatched", () => {
  const result = buildCooDataQuality(
    [{ id: "mission-e14-41-blocked", status: "completed", result: { task_results: [{ taskId: "task-e14-41-blocked", status: "blocked", progressPercent: 0, deliverable: "" }] } }],
    [{ id: "task-e14-41-blocked", mission_id: "mission-e14-41-blocked", status: "blocked" }],
    []
  );
  assert.equal(result.completedTaskStatusMismatchCount, 0);
  assert.equal(result.completedWithBlockedTasks.length, 1);
  assert.equal(result.completedUnverifiedMissionCount, 1);
  assert.equal(result.completedCertificationSummary.reasonCounts.tasks_blocked, 1);
});


test("E14.42: completed task evidence gaps are classified by cardinality, progress and deliverable", () => {
  const mission = (id: string, taskResults: any[]) => ({ id, status: "completed", result: { task_results: taskResults } });
  const evidence = (taskId: string, progress = 100, deliverable = "Livrable concret, détaillé et vérifiable de plus de vingt caractères.") => ({ taskId, status: "done", progressPercent: progress, deliverable });
  const missions = [
    mission("mission-e14-42-cardinality", [evidence("task-e14-42-a")]),
    mission("mission-e14-42-duplicate", [evidence("task-e14-42-b"), evidence("task-e14-42-b")]),
    mission("mission-e14-42-progress", [evidence("task-e14-42-c", 99)]),
    mission("mission-e14-42-deliverable", [evidence("task-e14-42-d", 100, "Court")]),
    mission("mission-e14-42-verified", [evidence("task-e14-42-e")]),
  ];
  const tasks = [
    { id: "task-e14-42-a", mission_id: "mission-e14-42-cardinality", status: "done" },
    { id: "task-e14-42-a2", mission_id: "mission-e14-42-cardinality", status: "done" },
    { id: "task-e14-42-b", mission_id: "mission-e14-42-duplicate", status: "done" },
    { id: "task-e14-42-c", mission_id: "mission-e14-42-progress", status: "done" },
    { id: "task-e14-42-d", mission_id: "mission-e14-42-deliverable", status: "done" },
    { id: "task-e14-42-e", mission_id: "mission-e14-42-verified", status: "done" },
  ];
  const result = buildCooDataQuality(missions, tasks, []);
  assert.equal(result.completedVerifiedMissionCount, 1);
  assert.equal(result.completedUnverifiedMissionCount, 4);
  assert.equal(result.completedEvidenceCardinalityIssueCount, 2);
  assert.equal(result.completedEvidenceProgressIssueCount, 1);
  assert.equal(result.completedEvidenceDeliverableIssueCount, 1);
  assert.deepEqual(result.completedCertificationSummary.reasonCounts, {
    task_evidence_missing_or_mismatched: 2,
    task_evidence_progress_incomplete: 1,
    task_evidence_deliverable_incomplete: 1,
    verified: 1,
  });
  assert.ok(result.findings.some(message => message.includes("jeu de preuves de tâches")));
  assert.ok(result.findings.some(message => message.includes("progression inférieure à 100%")));
  assert.ok(result.findings.some(message => message.includes("livrables de tâches absents ou trop courts")));
});


test("E14.43: completed task evidence reason codes partition certification rows without overlap", () => {
  const evidence = (taskId: string, progress = 100, deliverable = "Livrable concret, détaillé et vérifiable de plus de vingt caractères.") => ({
    taskId, status: "done", progressPercent: progress, deliverable,
  });
  const scenarios = [
    { id: "mission-e14-43-verified", taskId: "task-e14-43-verified", taskResults: [evidence("task-e14-43-verified")], reason: "verified" },
    { id: "mission-e14-43-missing", taskId: "task-e14-43-missing", taskResults: [], reason: "task_evidence_missing_or_mismatched" },
    { id: "mission-e14-43-extra", taskId: "task-e14-43-extra", taskResults: [evidence("task-e14-43-extra"), evidence("task-e14-43-unknown")], reason: "task_evidence_missing_or_mismatched" },
    { id: "mission-e14-43-duplicate", taskId: "task-e14-43-duplicate", taskResults: [evidence("task-e14-43-duplicate"), evidence("task-e14-43-duplicate")], reason: "task_evidence_missing_or_mismatched" },
    { id: "mission-e14-43-progress", taskId: "task-e14-43-progress", taskResults: [evidence("task-e14-43-progress", 99)], reason: "task_evidence_progress_incomplete" },
    { id: "mission-e14-43-deliverable", taskId: "task-e14-43-deliverable", taskResults: [evidence("task-e14-43-deliverable", 100, "Court")], reason: "task_evidence_deliverable_incomplete" },
  ];
  const missions = scenarios.map(scenario => ({
    id: scenario.id, status: "completed", result: { task_results: scenario.taskResults },
  }));
  const tasks = scenarios.map(scenario => ({
    id: scenario.taskId, mission_id: scenario.id, status: "done",
  }));
  const result = buildCooDataQuality(missions, tasks, []);
  const expectedReasonCounts = {
    verified: 1,
    task_evidence_missing_or_mismatched: 3,
    task_evidence_progress_incomplete: 1,
    task_evidence_deliverable_incomplete: 1,
  };
  assert.equal(result.completedCertificationSummary.completedMissionCount, scenarios.length);
  assert.equal(result.completedCertificationSummary.verifiedMissionCount, 1);
  assert.equal(result.completedCertificationSummary.unverifiedMissionCount, scenarios.length - 1);
  assert.deepEqual(result.completedCertificationSummary.reasonCounts, expectedReasonCounts);
  assert.equal(result.completedEvidenceCardinalityIssueCount, 3);
  assert.equal(result.completedEvidenceProgressIssueCount, 1);
  assert.equal(result.completedEvidenceDeliverableIssueCount, 1);
  assert.equal(result.completedCertificationReasonCountTotal, scenarios.length);
  assert.equal(result.completedCertificationReconciliation.isConsistent, true);
  assert.deepEqual(
    result.completedCertificationMatrix.map(row => ({ id: row.id, status: row.status, reasonCode: row.reasonCode })),
    scenarios.map(scenario => ({
      id: scenario.id, status: scenario.reason === "verified" ? "verified" : "unverified", reasonCode: scenario.reason,
    })).sort((a, b) => a.id.localeCompare(b.id)),
  );
});


test("E14.44: certification reason label registry covers known codes and fails closed for unknown codes", () => {
  const expected = {
    verified: "Mission certifiée",
    mission_id_ambiguous: "Identifiant mission dupliqué",
    mission_id_missing: "Identifiant mission absent",
    task_id_ambiguous: "Identifiant tâche dupliqué/absent",
    no_tasks: "Aucune tâche associée",
    tasks_status_invalid: "Statut de tâche enregistré inconnu/malformé",
    task_result_status_invalid: "Statut de preuve de tâche inconnu/malformé",
    tasks_status_mismatch: "Contradiction statut tâche/preuve",
    tasks_blocked: "Tâches bloquées",
    tasks_failed: "Tâches en échec",
    tasks_cancelled: "Tâches annulées",
    tasks_incomplete: "Tâches non terminées",
    task_evidence_missing_or_mismatched: "Jeu de preuves manquant/mal apparié",
    task_evidence_progress_incomplete: "Progression de preuve inférieure à 100%",
    task_evidence_deliverable_incomplete: "Livrable de tâche absent ou trop court",
    task_evidence_incomplete: "Preuves de tâches incomplètes",
  };
  for (const [code, label] of Object.entries(expected)) assert.equal(getCooCertificationReasonLabel(code), label, code);
  assert.equal(getCooCertificationReasonLabel("future_unknown_code"), "Motif de certification non reconnu");
  assert.equal(getCooCertificationReasonLabel(""), "Motif non renseigné");
  assert.equal(getCooCertificationReasonLabel(null), "Motif non renseigné");
});


test("E14.45: full completed-mission reason-code matrix partitions every certification row and has a label", () => {
  const evidence = (taskId: string, status = "done", progress = 100, deliverable = "Livrable complet, concret et vérifiable sur plus de vingt caractères.") => ({
    taskId, status, progressPercent: progress, deliverable,
  });
  const mission = (id: string, taskResults?: any[]) => ({
    id, status: "completed", result: taskResults ? { task_results: taskResults } : undefined,
  });
  const missions = [
    mission("mission-verified", [evidence("task-verified")]),
    mission("mission-ambiguous", [evidence("task-ambiguous")]),
    mission("mission-ambiguous", [evidence("task-ambiguous")]),
    mission("", []),
    mission("mission-task-identity", [evidence("task-identity")]),
    mission("mission-no-tasks"),
    mission("mission-invalid-task-status", [evidence("task-invalid-status")]),
    mission("mission-invalid-result-status", [evidence("task-invalid-result", "mystery")]),
    mission("mission-status-mismatch", [evidence("task-status-mismatch", "failed")]),
    mission("mission-blocked", [evidence("task-blocked", "blocked", 0, "")]),
    mission("mission-failed", [evidence("task-failed", "failed", 0, "")]),
    mission("mission-cancelled", [evidence("task-cancelled", "cancelled", 0, "")]),
    mission("mission-incomplete", [evidence("task-incomplete", "todo", 0, "")]),
    mission("mission-evidence-missing", []),
    mission("mission-progress-incomplete", [evidence("task-progress", "done", 99)]),
    mission("mission-deliverable-incomplete", [evidence("task-deliverable", "done", 100, "Court")]),
  ];
  const tasks = [
    { id: "task-verified", mission_id: "mission-verified", status: "done" },
    { id: "task-ambiguous", mission_id: "mission-ambiguous", status: "done" },
    { id: "", mission_id: "mission-task-identity", status: "done" },
    { id: "task-identity", mission_id: "mission-task-identity", status: "done" },
    { id: "task-invalid-status", mission_id: "mission-invalid-task-status", status: "mystery" },
    { id: "task-invalid-result", mission_id: "mission-invalid-result-status", status: "done" },
    { id: "task-status-mismatch", mission_id: "mission-status-mismatch", status: "done" },
    { id: "task-blocked", mission_id: "mission-blocked", status: "blocked" },
    { id: "task-failed", mission_id: "mission-failed", status: "failed" },
    { id: "task-cancelled", mission_id: "mission-cancelled", status: "cancelled" },
    { id: "task-incomplete", mission_id: "mission-incomplete", status: "todo" },
    { id: "task-evidence-missing", mission_id: "mission-evidence-missing", status: "done" },
    { id: "task-progress", mission_id: "mission-progress-incomplete", status: "done" },
    { id: "task-deliverable", mission_id: "mission-deliverable-incomplete", status: "done" },
  ];
  const tasksForIdentity = [
    ...tasks,
    { id: "task-identity", mission_id: "mission-task-identity", status: "done" },
  ];
  const result = buildCooDataQuality(missions, tasksForIdentity, []);
  const expectedReasonCounts = {
    mission_id_ambiguous: 2,
    mission_id_missing: 1,
    task_id_ambiguous: 1,
    no_tasks: 1,
    tasks_status_invalid: 1,
    task_result_status_invalid: 1,
    tasks_status_mismatch: 1,
    tasks_blocked: 1,
    tasks_failed: 1,
    tasks_cancelled: 1,
    tasks_incomplete: 1,
    task_evidence_missing_or_mismatched: 1,
    task_evidence_progress_incomplete: 1,
    task_evidence_deliverable_incomplete: 1,
    verified: 1,
  };
  assert.equal(result.completedCertificationMatrix.length, 16);
  assert.equal(result.completedCertificationSummary.completedMissionCount, 16);
  assert.equal(result.completedCertificationSummary.verifiedMissionCount, 1);
  assert.equal(result.completedCertificationSummary.unverifiedMissionCount, 15);
  assert.deepEqual(result.completedCertificationSummary.reasonCounts, expectedReasonCounts);
  assert.equal(result.completedCertificationReasonCountTotal, 16);
  assert.equal(result.completedCertificationReconciliation.isConsistent, true);
  assert.equal(result.completedAmbiguousMissionCount, 2);
  assert.ok(result.completedCertificationMatrix.every(row => getCooCertificationReasonLabel(row.reasonCode) !== "Motif de certification non reconnu"));
});

test("E14.46: completed certification is invariant under mission/task input order and canonicalizes identity whitespace", () => {
  const evidence = (taskId: string, status = "done") => ({
    taskId, status, progressPercent: 100,
    deliverable: "Livrable complet, concret et vérifiable sur plus de vingt caractères.",
  });
  const missions = [
    { id: "mission-verified", title: "Verified", status: "completed", result: { task_results: [evidence("task-verified")] } },
    { id: " mission-ambiguous ", title: "Ambiguous A", status: "completed", result: { task_results: [evidence("task-ambiguous-a")] } },
    { id: "mission-ambiguous", title: "Ambiguous B", status: "completed", result: { task_results: [evidence("task-ambiguous-b")] } },
    { id: "mission-task-identity", title: "Duplicate task identity", status: "completed", result: { task_results: [evidence("task-identity")] } },
    { id: "mission-invalid-status", title: "Invalid task status", status: "completed", result: { task_results: [evidence("task-invalid-status")] } },
    { id: "mission-no-tasks", title: "No tasks", status: "completed", result: { task_results: [] } },
    { id: "", title: "Missing mission identity", status: "completed", result: { task_results: [] } },
  ];
  const tasks = [
    { id: "task-verified", mission_id: "mission-verified", status: "done" },
    { id: "task-ambiguous-a", mission_id: "mission-ambiguous", status: "done" },
    { id: "task-ambiguous-b", mission_id: "mission-ambiguous", status: "done" },
    { id: "task-identity", mission_id: "mission-task-identity", status: "done" },
    { id: " task-identity ", mission_id: "mission-task-identity", status: "done" },
    { id: "task-invalid-status", mission_id: "mission-invalid-status", status: "mystery" },
    { id: "task-orphan", mission_id: "missing-mission", status: "todo" },
  ];
  const forward = buildCooDataQuality(missions, tasks, []);
  const reversed = buildCooDataQuality([...missions].reverse(), [...tasks].reverse(), []);

  const stableCertification = (result: ReturnType<typeof buildCooDataQuality>) => ({
    matrix: result.completedCertificationMatrix,
    summary: result.completedCertificationSummary,
    reconciliation: result.completedCertificationReconciliation,
    verifiedMissions: result.completedVerifiedMissions,
    reasonTotal: result.completedCertificationReasonCountTotal,
    ambiguousMissionIds: result.completedAmbiguousMissionCount,
    taskIdentityIssueMissionIds: result.completedTaskIdentityIssues.map(m => m.id).sort(),
    invalidTaskStatusMissionIds: result.completedWithInvalidTaskStatus.map(m => m.id).sort(),
    findings: [...result.findings].sort(),
  });

  assert.deepEqual(stableCertification(forward), stableCertification(reversed));
  assert.equal(forward.completedCertificationMatrix.length, 7);
  assert.equal(forward.completedCertificationSummary.completedMissionCount, 7);
  assert.equal(forward.completedCertificationSummary.verifiedMissionCount, 1);
  assert.equal(forward.completedCertificationSummary.unverifiedMissionCount, 6);
  assert.deepEqual(forward.completedCertificationSummary.reasonCounts, {
    mission_id_ambiguous: 2,
    mission_id_missing: 1,
    task_id_ambiguous: 1,
    tasks_status_invalid: 1,
    no_tasks: 1,
    verified: 1,
  });
  assert.equal(forward.completedCertificationReconciliation.isConsistent, true);
  assert.equal(forward.completedCertificationReasonCountTotal, 7);
  assert.equal(forward.completedTaskIdentityIssues.length, 1);
  assert.equal(forward.completedWithInvalidTaskStatus.length, 1);
  assert.equal(forward.orphanMissionTaskCount, 1);
});

test("E14.47: archived certification reconciliation detects reason distribution, row identity and status drift", () => {
  const validMatrix = [
    { id: "mission-verified", status: "verified", reasonCode: "verified" },
    { id: "mission-failed", status: "unverified", reasonCode: "tasks_failed" },
    { id: "mission-duplicate", status: "unverified", reasonCode: "mission_id_ambiguous" },
    { id: " mission-duplicate ", status: "unverified", reasonCode: "mission_id_ambiguous" },
    { id: "", status: "unverified", reasonCode: "mission_id_missing" },
  ];
  const validSummary = {
    completedMissionCount: 5, verifiedMissionCount: 1, unverifiedMissionCount: 4,
    reasonCounts: { verified: 1, tasks_failed: 1, mission_id_ambiguous: 2, mission_id_missing: 1 },
  };
  const valid = reconcileCooCertificationReportSnapshot({
    summary: validSummary, matrix: validMatrix,
    dashboardCompletedMissionCount: 5, dashboardVerifiedMissionCount: 1, dashboardUnverifiedMissionCount: 4,
    internalReconciliation: { isConsistent: true },
  });
  assert.deepEqual(valid, []);

  const wrongReasonDistribution = reconcileCooCertificationReportSnapshot({
    summary: { ...validSummary, reasonCounts: { verified: 1, tasks_failed: 2, mission_id_ambiguous: 1, mission_id_missing: 1 } },
    matrix: validMatrix, dashboardCompletedMissionCount: 5, dashboardVerifiedMissionCount: 1, dashboardUnverifiedMissionCount: 4,
    internalReconciliation: { isConsistent: true },
  });
  assert.ok(wrongReasonDistribution.includes("Les motifs de certification ne correspondent pas à la répartition des lignes de la matrice."));

  const duplicateIdVerified = reconcileCooCertificationReportSnapshot({
    summary: { completedMissionCount: 2, verifiedMissionCount: 1, unverifiedMissionCount: 1, reasonCounts: { verified: 1, mission_id_ambiguous: 1 } },
    matrix: [{ id: "duplicate", status: "verified", reasonCode: "verified" }, { id: " duplicate ", status: "unverified", reasonCode: "mission_id_ambiguous" }],
    dashboardCompletedMissionCount: 2, dashboardVerifiedMissionCount: 1, dashboardUnverifiedMissionCount: 1,
    internalReconciliation: { isConsistent: true },
  });
  assert.ok(duplicateIdVerified.includes("Un identifiant mission dupliqué n'est pas classé mission_id_ambiguous."));

  const unknownReason = reconcileCooCertificationReportSnapshot({
    summary: { completedMissionCount: 1, verifiedMissionCount: 0, unverifiedMissionCount: 1, reasonCounts: { future_unknown: 1 } },
    matrix: [{ id: "mission-future", status: "unverified", reasonCode: "future_unknown" }],
    dashboardCompletedMissionCount: 1, dashboardVerifiedMissionCount: 0, dashboardUnverifiedMissionCount: 1,
    internalReconciliation: { isConsistent: true },
  });
  assert.ok(unknownReason.includes("La matrice contient un motif de certification non reconnu."));
});

test("E14.48: archived verified-mission list must exactly match verified matrix IDs", () => {
  const summary = { completedMissionCount: 2, verifiedMissionCount: 1, unverifiedMissionCount: 1, reasonCounts: { verified: 1, tasks_failed: 1 } };
  const matrix = [
    { id: "mission-verified", status: "verified", reasonCode: "verified" },
    { id: "mission-failed", status: "unverified", reasonCode: "tasks_failed" },
  ];
  const base = {
    summary, matrix,
    dashboardCompletedMissionCount: 2, dashboardVerifiedMissionCount: 1, dashboardUnverifiedMissionCount: 1,
    internalReconciliation: { isConsistent: true },
  };
  assert.deepEqual(reconcileCooCertificationReportSnapshot({ ...base, verifiedMissions: [{ id: "mission-verified" }] }), []);
  const mismatched = reconcileCooCertificationReportSnapshot({ ...base, verifiedMissions: [{ id: "mission-failed" }] });
  assert.ok(mismatched.includes("La liste des missions vérifiées ne correspond pas à la matrice de certification."));
  const duplicate = reconcileCooCertificationReportSnapshot({ ...base, verifiedMissions: [{ id: "mission-verified" }, { id: "mission-verified" }] });
  assert.ok(duplicate.includes("La liste des missions vérifiées ne correspond pas à la matrice de certification."));
  assert.deepEqual(reconcileCooCertificationReportSnapshot(base), [], "legacy snapshot without the verified list remains readable");
});

test("E14.49: archived internal reconciliation flags must match independently recomputed values", () => {
  const summary = { completedMissionCount: 2, verifiedMissionCount: 1, unverifiedMissionCount: 1, reasonCounts: { verified: 1, tasks_failed: 1 } };
  const matrix = [
    { id: "mission-verified", status: "verified", reasonCode: "verified" },
    { id: "mission-failed", status: "unverified", reasonCode: "tasks_failed" },
  ];
  const base = {
    summary, matrix, verifiedMissions: [{ id: "mission-verified" }],
    dashboardCompletedMissionCount: 2, dashboardVerifiedMissionCount: 1, dashboardUnverifiedMissionCount: 1,
  };
  const validFlags = { matrixMatchesCompletedCount: true, reasonCountsMatch: true, verifiedCountMatches: true, unverifiedCountMatches: true, verifiedListMatches: true, isConsistent: true };
  assert.deepEqual(reconcileCooCertificationReportSnapshot({ ...base, internalReconciliation: validFlags }), []);

  const contradictoryDetail = reconcileCooCertificationReportSnapshot({
    ...base, internalReconciliation: { ...validFlags, matrixMatchesCompletedCount: false },
  });
  assert.ok(contradictoryDetail.includes("Un indicateur interne de réconciliation contredit les contrôles recalculés."));
  assert.ok(contradictoryDetail.includes("Le drapeau interne de cohérence contredit les indicateurs détaillés."));

  const contradictoryOverall = reconcileCooCertificationReportSnapshot({
    ...base, internalReconciliation: { ...validFlags, isConsistent: false },
  });
  assert.ok(contradictoryOverall.includes("Le drapeau interne de cohérence contredit les indicateurs détaillés."));
});

test("E14.50: certification snapshot presence and archived reason total are reconciled", () => {
  const summary = { completedMissionCount: 2, verifiedMissionCount: 1, unverifiedMissionCount: 1, reasonCounts: { verified: 1, tasks_failed: 1 } };
  const matrix = [
    { id: "mission-verified", status: "verified", reasonCode: "verified" },
    { id: "mission-failed", status: "unverified", reasonCode: "tasks_failed" },
  ];
  const base = {
    summary, matrix, verifiedMissions: [{ id: "mission-verified" }],
    dashboardCompletedMissionCount: 2, dashboardVerifiedMissionCount: 1, dashboardUnverifiedMissionCount: 1,
    internalReconciliation: { isConsistent: true }, reportedReasonCountTotal: 2,
  };
  assert.deepEqual(reconcileCooCertificationReportSnapshot(base), []);
  const missingSummary = reconcileCooCertificationReportSnapshot({ ...base, summary: undefined });
  assert.ok(missingSummary.includes("Le snapshot de certification est incomplet : résumé absent ou invalide malgré des données de certification."));
  const wrongArchivedTotal = reconcileCooCertificationReportSnapshot({ ...base, reportedReasonCountTotal: 3 });
  assert.ok(wrongArchivedTotal.includes("Le total de motifs archivé ne correspond pas au résumé de certification."));
  const invalidArchivedTotal = reconcileCooCertificationReportSnapshot({ ...base, reportedReasonCountTotal: Number.NaN });
  assert.ok(invalidArchivedTotal.includes("Le total de motifs archivé est invalide."));
  assert.deepEqual(reconcileCooCertificationReportSnapshot({}), [], "legacy report without certification snapshot remains readable");
});
