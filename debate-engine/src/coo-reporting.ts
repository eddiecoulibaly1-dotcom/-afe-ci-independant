export type ReportingMission = {
  id: string;
  status: string;
  created_at?: string | null;
  effective_department_id?: string | null;
  title?: string;
  department_name?: string;
  result?: {
    summary?: string;
    analysis?: string;
    deliverables?: unknown[];
    task_results?: Array<{ taskId?: string; status?: string; progressPercent?: number; deliverable?: string; summary?: string }>;
  } | null;
};
export type ReportingTask = {
  id: string;
  title?: string;
  created_at?: string | null;
  due_at?: string | null;
  blocked_reason?: string | null;
  department_name?: string | null;
  mission_id?: string | null;
  status: string;
  effective_department_id?: string | null;
};
export type DepartmentPerformance = { id?: string; missionCount: number; taskCount?: number };


export type CooDecisionEvidence = {
  missionId: string;
  missionTitle: string;
  department: string;
  evidenceType: "mission_summary" | "mission_analysis" | "mission_deliverable" | "task_deliverable";
  taskId: string | null;
  status: string | null;
  progressPercent: number | null;
  deliverable: string;
};
export function buildCooDecisionSections(
  missions: ReportingMission[],
  tasks: ReportingTask[],
  pendingApprovals: Array<{ id?: string; mission_id?: string; action_key?: string; risk_level?: string }> = [],
  priorityAlerts: Array<{ severity?: string; title?: string; description?: string; alert_type?: string; task_id?: string; mission_id?: string }> = [],
  missionsAtRisk: Array<{ id?: string; title?: string; status?: string; department_name?: string; due_at?: string | null }> = []
) {
  const evidence: CooDecisionEvidence[] = [];
  const add = (mission: ReportingMission, evidenceType: CooDecisionEvidence["evidenceType"], text: unknown, taskId: string | null = null, status: string | null = null, progressPercent: number | null = null) => {
    if (typeof text !== "string" || !text.trim()) return;
    evidence.push({ missionId: mission.id, missionTitle: mission.title || "Mission non nommée", department: mission.department_name || "Direction non renseignée", evidenceType, taskId, status, progressPercent, deliverable: text.trim() });
  };
  for (const mission of missions) {
    const result = mission.result;
    add(mission, "mission_summary", result?.summary);
    add(mission, "mission_analysis", result?.analysis);
    for (const item of Array.isArray(result?.deliverables) ? result.deliverables : []) add(mission, "mission_deliverable", item);
    for (const taskResult of Array.isArray(result?.task_results) ? result.task_results : []) {
      add(mission, "task_deliverable", taskResult.deliverable || taskResult.summary, taskResult.taskId ?? null, taskResult.status ?? null, taskResult.progressPercent ?? null);
    }
  }
  const uniqueEvidence = evidence.filter((item, index, all) => all.findIndex(other => other.missionId === item.missionId && other.taskId === item.taskId && other.deliverable === item.deliverable) === index);
  const financialPattern = /tr[eé]sorerie|cash.?flow|flux de caisse|budget|financ|fonds|liquidit|chiffre d'affaires|revenu|marge|rentabil|investissement|co[uû]t|prix|d[eé]pense|encaissement|d[eé]caissement/i;
  const projectionPattern = /projection|pr[eé]vision|sc[eé]nario|simulation|hypoth[eè]se|forecast|horizon|pr[eé]visionnel/i;
  const financialEvidence = uniqueEvidence.filter(item => financialPattern.test(item.deliverable));
  const projectionEvidence = uniqueEvidence.filter(item => projectionPattern.test(item.deliverable));
  const blockedTasks = tasks.filter(t => t.status === "blocked");
  const overdueTasks = tasks.filter(t => t.due_at && new Date(t.due_at).getTime() < Date.now() && !["done", "cancelled"].includes(t.status));
  const criticalAlerts = priorityAlerts.filter(a => a.severity === "critical");
  const reportedRiskPattern = /risque|menace|exposition|vuln[eé]rabilit|incertitude|fragilit|mitigation|d[eé]pendance|perte|retard|concentration|non.?conformit[eé]|impact n[eé]gatif/i;
  const reportedRisks = uniqueEvidence.filter(item => reportedRiskPattern.test(item.deliverable)).map(item => ({ ...item, classification: "reported-risk-mention", requiresValidation: true }));
  const recommendations = [
    ...(blockedTasks.length ? ["Prioriser la levée des tâches bloquées et documenter les dépendances avant de valider les conclusions concernées."] : []),
    ...(overdueTasks.length ? ["Arbitrer les tâches en retard : confirmer leur responsable, replanifier les échéances et expliquer les écarts."] : []),
    ...(pendingApprovals.length ? ["Traiter les approbations humaines en attente; aucune action soumise à validation ne doit être considérée comme autorisée."] : []),
    ...(criticalAlerts.length ? ["Escalader les alertes critiques et demander une preuve de résolution ou un plan de mitigation."] : []),
    ...(reportedRisks.length ? ["Faire examiner et classer les risques mentionnés dans les livrables; ils ne constituent pas encore un registre de risques validé."] : []),
    ...(financialEvidence.length ? ["Faire valider les éléments financiers et convertir les preuves narratives en plan de trésorerie daté et rapproché."] : ["Faire produire un plan de trésorerie chiffré et sourcé avant toute décision financière."]),
    ...(projectionEvidence.length ? ["Vérifier les hypothèses, l'horizon et les scénarios des projections documentées."] : ["Faire produire des projections avec hypothèses explicites, horizon et scénarios avant tout arbitrage stratégique."])
  ];
  const cashflowPlan = {
    status: financialEvidence.length ? "evidence-found-not-structured" : "missing",
    structuredPlanValidated: false,
    evidence: financialEvidence,
    requiredInputs: ["Solde de trésorerie initial daté et source", "Encaissements prévus avec date, montant et probabilité", "Décaissements prévus avec date, montant et catégorie", "Solde projeté par période et rapprochement", "Seuil de liquidité, besoin de financement et hypothèses"]
  };
  const projectionPlan = {
    status: projectionEvidence.length ? "evidence-found-not-validated" : "missing",
    validated: false,
    evidence: projectionEvidence,
    requiredInputs: ["Horizon de projection", "Hypothèses et sources", "Scénarios prudent, central et optimiste", "Sensibilités et principaux écarts", "Risques de réalisation"]
  };
  // Narrative evidence is not enough to certify a decision-ready financial dossier.
  const readinessStatus = cashflowPlan.structuredPlanValidated && projectionPlan.validated && blockedTasks.length === 0 && overdueTasks.length === 0 && pendingApprovals.length === 0 && criticalAlerts.length === 0 ? "review-ready" : "incomplete";
  return {
    analysisPerformed: uniqueEvidence,
    projections: projectionEvidence,
    cashflow: financialEvidence,
    cashflowPlan,
    projectionPlan,
    riskZones: {
      blockedTasks: blockedTasks.map(t => ({ title: t.title, department: t.department_name, blockedReason: t.blocked_reason ?? null })),
      overdueTasks: overdueTasks.map(t => ({ title: t.title, department: t.department_name, dueAt: t.due_at, status: t.status })),
      missionsAtRisk,
      alerts: priorityAlerts,
      reportedRisks
    },
    recommendations,
    decisionReadiness: {
      financialEvidenceCount: financialEvidence.length,
      projectionEvidenceCount: projectionEvidence.length,
      blockedTaskCount: blockedTasks.length,
      overdueTaskCount: overdueTasks.length,
      pendingHumanApprovalCount: pendingApprovals.length,
      criticalAlertCount: criticalAlerts.length,
      status: readinessStatus,
      limitations: ["Les éléments financiers et projections retrouvés sont des preuves narratives; aucun plan de trésorerie structuré ou scénario chiffré n'est réputé validé.", "Les chiffres doivent être rapprochés des sources et hypothèses avant engagement."]
    }
  };
}

function hasCompleteTaskEvidence(mission: ReportingMission, tasks: ReportingTask[]): boolean {
  const taskResults = mission.result?.task_results;
  const taskIds = tasks.map(task => typeof task.id === "string" ? task.id.trim() : "");
  if (taskIds.some(id => !id) || new Set(taskIds).size !== taskIds.length) return false;
  if (!Array.isArray(taskResults) || taskResults.length !== taskIds.length) return false;
  const evidenceById = new Map<string, { status?: string; progressPercent?: number; deliverable?: string }>();
  for (const result of taskResults) {
    const id = typeof result?.taskId === "string" ? result.taskId.trim() : "";
    if (!id || evidenceById.has(id)) return false;
    evidenceById.set(id, result);
  }
  return evidenceById.size === taskIds.length && taskIds.every(id => {
    const evidence = evidenceById.get(id);
    return evidence?.status === "done" && Number(evidence.progressPercent) === 100 &&
      typeof evidence.deliverable === "string" && evidence.deliverable.trim().length >= 20;
  });
}

function classifyTaskEvidenceIssue(mission: ReportingMission, tasks: ReportingTask[]): string | null {
  const taskResults = mission.result?.task_results;
  const taskIds = tasks.map(task => typeof task.id === "string" ? task.id.trim() : "");
  if (taskIds.some(id => !id) || new Set(taskIds).size !== taskIds.length) return "task_evidence_missing_or_mismatched";
  if (!Array.isArray(taskResults) || taskResults.length !== taskIds.length) return "task_evidence_missing_or_mismatched";
  const evidenceById = new Map<string, { status?: string; progressPercent?: number; deliverable?: string }>();
  for (const result of taskResults) {
    const id = typeof result?.taskId === "string" ? result.taskId.trim() : "";
    if (!id || evidenceById.has(id)) return "task_evidence_missing_or_mismatched";
    evidenceById.set(id, result);
  }
  if (evidenceById.size !== taskIds.length || taskIds.some(id => !evidenceById.has(id))) return "task_evidence_missing_or_mismatched";
  if (taskIds.some(id => Number(evidenceById.get(id)?.progressPercent) !== 100)) return "task_evidence_progress_incomplete";
  if (taskIds.some(id => typeof evidenceById.get(id)?.deliverable !== "string" || evidenceById.get(id)!.deliverable!.trim().length < 20)) return "task_evidence_deliverable_incomplete";
  return null;
}

export function buildCooReportActivity(
  missions: Array<{ created_at?: string | null }>,
  tasks: Array<{ created_at?: string | null }>,
  periodStart: string,
  periodEnd: string
) {
  const startMs = Date.parse(periodStart);
  const endMs = Date.parse(periodEnd);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    throw new Error("Invalid reporting period");
  }
  const inPeriod = (value?: string | null) => {
    if (typeof value !== "string") return false;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) && timestamp >= startMs && timestamp <= endMs;
  };
  return {
    missionsCreated: missions.filter(m => inPeriod(m.created_at)).length,
    tasksCreated: tasks.filter(t => inPeriod(t.created_at)).length
  };
}

export function buildCooReportIdempotencyKey(reportType: string, periodStart: string, periodEnd: string) {
  const startMs = Date.parse(periodStart);
  const endMs = Date.parse(periodEnd);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    throw new Error("Invalid reporting period");
  }
  return reportType + ":v3:" + startMs + ":" + endMs;
}
export function resolveTaskDepartmentId(
  task: { department_id?: string | null },
  mission?: { effective_department_id?: string | null } | null,
  agent?: { department_id?: string | null } | null
): string | null {
  return task.department_id || mission?.effective_department_id || agent?.department_id || null;
}
function countDuplicateIds(records: Array<{ id?: string | null }>): number {
  const seen = new Set<string>();
  let duplicateRows = 0;
  for (const record of records) {
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id) continue;
    if (seen.has(id)) duplicateRows++;
    else seen.add(id);
  }
  return duplicateRows;
}

export function buildCooDataQuality(
  missions: ReportingMission[],
  tasks: ReportingTask[],
  departmentPerformance: DepartmentPerformance[]
) {
  const tasksByMission = new Map<string, ReportingTask[]>();
  for (const task of tasks) {
    const missionId = typeof task.mission_id === "string" ? task.mission_id.trim() : "";
    if (!missionId) continue;
    const linked = tasksByMission.get(missionId) ?? [];
    linked.push(task);
    tasksByMission.set(missionId, linked);
  }
  const duplicateMissionIdCount = countDuplicateIds(missions);
  const duplicateTaskIdCount = countDuplicateIds(tasks);
  const duplicateDepartmentIdCount = countDuplicateIds(departmentPerformance);
  const taskIdCounts = new Map<string, number>();
  for (const task of tasks) {
    const id = typeof task.id === "string" ? task.id.trim() : "";
    if (!id) continue;
    taskIdCounts.set(id, (taskIdCounts.get(id) ?? 0) + 1);
  }
  const ambiguousTaskIds = new Set([...taskIdCounts].filter(([, count]) => count > 1).map(([id]) => id));
  const missionIdCounts = new Map<string, number>();
  for (const mission of missions) {
    const id = typeof mission.id === "string" ? mission.id.trim() : "";
    if (!id) continue;
    missionIdCounts.set(id, (missionIdCounts.get(id) ?? 0) + 1);
  }
  const ambiguousMissionIds = new Set([...missionIdCounts].filter(([, count]) => count > 1).map(([id]) => id));
  const completed = missions.filter(m => m.status === "completed");
  const completedAmbiguous = completed.filter(m => ambiguousMissionIds.has(m.id.trim()));
  const completedUnidentified = completed.filter(m => !m.id.trim());
  const certifiableCompleted = completed.filter(m => {
    const id = m.id.trim();
    return Boolean(id) && missionIdCounts.get(id) === 1;
  });
  // Task identity ambiguity blocks individual certification and task-quality attribution.
  const completedTaskIdentityIssues = certifiableCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    return linked.length > 0 && linked.some(t => {
      const id = typeof t.id === "string" ? t.id.trim() : "";
      return !id || ambiguousTaskIds.has(id);
    });
  });
  const taskIdentityIssueMissionIds = new Set(completedTaskIdentityIssues.map(m => m.id.trim()));
  const taskIdentitySafeCompleted = certifiableCompleted.filter(m => !taskIdentityIssueMissionIds.has(m.id.trim()));
  const completedWithoutTasks = certifiableCompleted.filter(m => !(tasksByMission.get(m.id.trim())?.length));
  const validTaskStatuses = new Set(["todo", "in_progress", "blocked", "failed", "cancelled", "canceled", "done"]);
  const completedWithInvalidTaskStatus = taskIdentitySafeCompleted.filter(m => (tasksByMission.get(m.id.trim()) ?? []).some(t => !validTaskStatuses.has(t.status)));
  const taskStatusValidCompleted = taskIdentitySafeCompleted.filter(m => !completedWithInvalidTaskStatus.some(issue => issue.id.trim() === m.id.trim()));
  const completedWithInvalidTaskResultStatus = taskStatusValidCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    const results = m.result?.task_results;
    if (!linked.length || !Array.isArray(results)) return false;
    const evidenceById = new Map<string, { status?: string }>();
    for (const result of results) {
      const id = typeof result?.taskId === "string" ? result.taskId.trim() : "";
      if (!id || evidenceById.has(id)) return false;
      evidenceById.set(id, result);
    }
    return linked.some(task => {
      const evidence = evidenceById.get(task.id.trim());
      return Boolean(evidence) && !validTaskStatuses.has(evidence?.status ?? "");
    });
  });
  const invalidTaskResultStatusMissionIds = new Set(completedWithInvalidTaskResultStatus.map(m => m.id.trim()));
  const taskResultStatusValidCompleted = taskStatusValidCompleted.filter(m => !invalidTaskResultStatusMissionIds.has(m.id.trim()));
  const completedTaskStatusMismatches = taskResultStatusValidCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    const results = m.result?.task_results;
    if (!linked.length || !Array.isArray(results)) return false;
    const evidenceById = new Map<string, { status?: string }>();
    for (const result of results) {
      const id = typeof result?.taskId === "string" ? result.taskId.trim() : "";
      if (!id || evidenceById.has(id)) return false;
      evidenceById.set(id, result);
    }
    return linked.some(task => {
      const evidence = evidenceById.get(task.id.trim());
      return Boolean(evidence) && validTaskStatuses.has(evidence?.status ?? "") && evidence?.status !== task.status;
    });
  });
  const taskStatusMismatchMissionIds = new Set(completedTaskStatusMismatches.map(m => m.id.trim()));
  const taskStatusReconciledCompleted = taskResultStatusValidCompleted.filter(m => !taskStatusMismatchMissionIds.has(m.id.trim()));
  const completedWithIncompleteTasks = taskStatusReconciledCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    return linked.length > 0 && linked.some(t => t.status !== "done");
  });
  const completedWithBlockedTasks = taskStatusReconciledCompleted.filter(m => (tasksByMission.get(m.id.trim()) ?? []).some(t => t.status === "blocked"));
  const completedWithFailedTasks = taskStatusReconciledCompleted.filter(m => (tasksByMission.get(m.id.trim()) ?? []).some(t => t.status === "failed"));
  const completedWithCancelledTasks = taskStatusReconciledCompleted.filter(m => (tasksByMission.get(m.id.trim()) ?? []).some(t => t.status === "cancelled" || t.status === "canceled"));
  const completedWithOtherIncompleteTasks = taskStatusReconciledCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    return linked.some(t => t.status !== "done") && !linked.some(t => !validTaskStatuses.has(t.status)) && !linked.some(t => t.status === "blocked" || t.status === "failed" || t.status === "cancelled" || t.status === "canceled");
  });
  const completedVerified = taskStatusReconciledCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    return linked.length > 0 && linked.every(t => t.status === "done") && hasCompleteTaskEvidence(m, linked);
  });
  const completedWithoutEvidence = taskStatusReconciledCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    return linked.length > 0 && linked.every(t => t.status === "done") && !hasCompleteTaskEvidence(m, linked);
  });
  const completedEvidenceCardinalityIssues = taskStatusReconciledCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    return linked.length > 0 && linked.every(t => t.status === "done") && classifyTaskEvidenceIssue(m, linked) === "task_evidence_missing_or_mismatched";
  });
  const completedEvidenceProgressIssues = taskStatusReconciledCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    return linked.length > 0 && linked.every(t => t.status === "done") && classifyTaskEvidenceIssue(m, linked) === "task_evidence_progress_incomplete";
  });
  const completedEvidenceDeliverableIssues = taskStatusReconciledCompleted.filter(m => {
    const linked = tasksByMission.get(m.id.trim()) ?? [];
    return linked.length > 0 && linked.every(t => t.status === "done") && classifyTaskEvidenceIssue(m, linked) === "task_evidence_deliverable_incomplete";
  });
  const completedVerifiedMissionCount = completedVerified.length;
  const completedUnverifiedMissionCount = completedWithoutTasks.length + completedWithIncompleteTasks.length + completedWithoutEvidence.length + completedAmbiguous.length + completedUnidentified.length + completedTaskIdentityIssues.length + completedWithInvalidTaskStatus.length + completedWithInvalidTaskResultStatus.length + completedTaskStatusMismatches.length;
  const completedCertificationMatrix = completed.map(m => {
    const id = m.id.trim();
    const linked = tasksByMission.get(id) ?? [];
    let reasonCode: string;
    if (ambiguousMissionIds.has(id)) reasonCode = "mission_id_ambiguous";
    else if (!id) reasonCode = "mission_id_missing";
    else if (taskIdentityIssueMissionIds.has(id)) reasonCode = "task_id_ambiguous";
    else if (!linked.length) reasonCode = "no_tasks";
    else if (completedWithInvalidTaskStatus.some(issue => issue.id.trim() === id)) reasonCode = "tasks_status_invalid";
    else if (invalidTaskResultStatusMissionIds.has(id)) reasonCode = "task_result_status_invalid";
    else if (taskStatusMismatchMissionIds.has(id)) reasonCode = "tasks_status_mismatch";
    else if (linked.some(task => task.status === "blocked")) reasonCode = "tasks_blocked";
    else if (linked.some(task => task.status === "failed")) reasonCode = "tasks_failed";
    else if (linked.some(task => task.status === "cancelled" || task.status === "canceled")) reasonCode = "tasks_cancelled";
    else if (linked.some(task => task.status !== "done")) reasonCode = "tasks_incomplete";
    else if (classifyTaskEvidenceIssue(m, linked) === "task_evidence_missing_or_mismatched") reasonCode = "task_evidence_missing_or_mismatched";
    else if (classifyTaskEvidenceIssue(m, linked) === "task_evidence_progress_incomplete") reasonCode = "task_evidence_progress_incomplete";
    else if (classifyTaskEvidenceIssue(m, linked) === "task_evidence_deliverable_incomplete") reasonCode = "task_evidence_deliverable_incomplete";
    else reasonCode = "verified";
    return {
      id: m.id,
      title: m.title ?? "",
      department: m.department_name ?? "Non affectée",
      status: reasonCode === "verified" ? "verified" : "unverified",
      reasonCode,
    };
  }).sort((a, b) => a.id.localeCompare(b.id) || a.title.localeCompare(b.title) || a.reasonCode.localeCompare(b.reasonCode));
  const completedCertificationReasonCounts: Record<string, number> = {};
  for (const row of completedCertificationMatrix) {
    completedCertificationReasonCounts[row.reasonCode] = (completedCertificationReasonCounts[row.reasonCode] ?? 0) + 1;
  }
  const completedVerifiedMissions = completedCertificationMatrix.filter(row => row.status === "verified");
  const completedCertificationSummary = {
    completedMissionCount: completedCertificationMatrix.length,
    verifiedMissionCount: completedVerifiedMissionCount,
    unverifiedMissionCount: completedUnverifiedMissionCount,
    reasonCounts: completedCertificationReasonCounts,
  };
  const completedCertificationReasonCountTotal = Object.values(completedCertificationReasonCounts).reduce((sum, count) => sum + count, 0);
  const matrixVerifiedIds = completedCertificationMatrix.filter(row => row.status === "verified").map(row => row.id).sort((a, b) => a.localeCompare(b));
  const verifiedMissionIds = completedVerifiedMissions.map(row => row.id).sort((a, b) => a.localeCompare(b));
  const completedCertificationReconciliation = {
    matrixMatchesCompletedCount: completedCertificationMatrix.length === completed.length,
    reasonCountsMatch: completedCertificationReasonCountTotal === completed.length,
    verifiedCountMatches: matrixVerifiedIds.length === completedVerifiedMissionCount,
    unverifiedCountMatches: completedUnverifiedMissionCount === completed.length - completedVerifiedMissionCount,
    verifiedListMatches: matrixVerifiedIds.length === verifiedMissionIds.length && matrixVerifiedIds.every((id, index) => id === verifiedMissionIds[index]),
    isConsistent: completedCertificationMatrix.length === completed.length &&
      completedCertificationReasonCountTotal === completed.length &&
      matrixVerifiedIds.length === completedVerifiedMissionCount &&
      completedUnverifiedMissionCount === completed.length - completedVerifiedMissionCount &&
      matrixVerifiedIds.length === verifiedMissionIds.length && matrixVerifiedIds.every((id, index) => id === verifiedMissionIds[index]),
  };
  const missionIds = new Set(missions.map(m => m.id.trim()).filter(Boolean));
  const orphanMissionTasks = tasks.filter(t => {
    const missionId = typeof t.mission_id === "string" ? t.mission_id.trim() : "";
    return Boolean(missionId) && !missionIds.has(missionId);
  });
  const assignedMissionCount = missions.filter(m => Boolean(m.effective_department_id)).length;
  const unassignedMissions = missions.filter(m => !m.effective_department_id);
  const knownDepartmentIds = new Set(departmentPerformance.map(d => d.id).filter((id): id is string => typeof id === "string" && id.length > 0));
  // An empty catalog is not evidence that assigned department IDs are valid.
  // Flag every assigned mission when no matching department is present.
  const missionsWithUnknownDepartment = missions.filter(m => Boolean(m.effective_department_id) && !knownDepartmentIds.has(m.effective_department_id as string));
  const tasksWithUnknownDepartment = tasks.filter(t => Boolean(t.effective_department_id) && !knownDepartmentIds.has(t.effective_department_id as string));
  const departmentMissionCount = departmentPerformance.reduce((n, d) => n + (Number.isFinite(d.missionCount) ? d.missionCount : 0), 0);
  const assignedTaskCount = tasks.filter(t => Boolean(t.effective_department_id)).length;
  const unassignedTaskCount = tasks.length - assignedTaskCount;
  const departmentTaskCount = departmentPerformance.reduce((n, d) => n + (Number.isFinite(d.taskCount) ? Number(d.taskCount) : 0), 0);
  const missionById = new Map<string, ReportingMission>();
  for (const mission of missions) {
    const id = mission.id.trim();
    if (id && missionIdCounts.get(id) === 1) missionById.set(id, mission);
  }
  const taskDepartmentMismatches = tasks.filter(t => {
    const missionId = typeof t.mission_id === "string" ? t.mission_id.trim() : "";
    const mission = missionId ? missionById.get(missionId) : null;
    return Boolean(mission?.effective_department_id && t.effective_department_id && mission.effective_department_id !== t.effective_department_id);
  });
  const findings: string[] = [];
  if (!completedCertificationReconciliation.isConsistent) findings.push("La matrice de certification des missions terminées ne se réconcilie pas avec les totaux et listes de certification.");
  if (duplicateMissionIdCount) findings.push(duplicateMissionIdCount + " ligne(s) mission dupliquée(s) dans le portefeuille; les métriques de mission peuvent être biaisées.");
  if (completedAmbiguous.length) findings.push(completedAmbiguous.length + " mission(s) terminée(s) ont un identifiant dupliqué; certification individuelle suspendue jusqu'à résolution de l'identité.");
  if (completedUnidentified.length) findings.push(completedUnidentified.length + " mission(s) terminée(s) sans identifiant; certification impossible.");
  if (completedTaskIdentityIssues.length) findings.push(completedTaskIdentityIssues.length + " mission(s) terminée(s) ont des identifiants de tâche dupliqués ou manquants; certification suspendue jusqu'à résolution de l'identité des tâches.");
  if (duplicateTaskIdCount) findings.push(duplicateTaskIdCount + " ligne(s) tâche dupliquée(s); la complétude des livrables doit être revue.");
  if (duplicateDepartmentIdCount) findings.push(duplicateDepartmentIdCount + " ligne(s) direction dupliquée(s) dans le référentiel/performance; les totaux par direction peuvent être biaisés.");
  if (completedWithoutTasks.length) findings.push(completedWithoutTasks.length + " mission(s) terminée(s) sans tâche opérationnelle associée : exécution non démontrée par le registre des tâches.");
  if (completedWithInvalidTaskStatus.length) findings.push(completedWithInvalidTaskStatus.length + " mission(s) terminée(s) ont un statut de tâche inconnu ou malformé; certification suspendue.");
  if (completedWithInvalidTaskResultStatus.length) findings.push(completedWithInvalidTaskResultStatus.length + " mission(s) terminée(s) ont un statut de tâche-résultat inconnu ou malformé; certification suspendue.");
  if (completedTaskStatusMismatches.length) findings.push(completedTaskStatusMismatches.length + " mission(s) terminée(s) présentent une contradiction entre le statut de tâche enregistré et le statut de preuve; certification suspendue.");
  if (completedWithBlockedTasks.length) findings.push(completedWithBlockedTasks.length + " mission(s) terminée(s) ont des tâches bloquées; certification suspendue.");
  if (completedWithFailedTasks.length) findings.push(completedWithFailedTasks.length + " mission(s) terminée(s) ont des tâches en échec; certification suspendue.");
  if (completedWithCancelledTasks.length) findings.push(completedWithCancelledTasks.length + " mission(s) terminée(s) ont des tâches annulées; certification suspendue.");
  if (completedWithOtherIncompleteTasks.length) findings.push(completedWithOtherIncompleteTasks.length + " mission(s) terminée(s) possèdent des tâches non terminées : clôture incohérente.");
  if (completedEvidenceCardinalityIssues.length) findings.push(completedEvidenceCardinalityIssues.length + " mission(s) terminée(s) ont un jeu de preuves de tâches manquant, supplémentaire, dupliqué ou mal apparié.");
  if (completedEvidenceProgressIssues.length) findings.push(completedEvidenceProgressIssues.length + " mission(s) terminée(s) ont des preuves de tâches avec progression inférieure à 100%.");
  if (completedEvidenceDeliverableIssues.length) findings.push(completedEvidenceDeliverableIssues.length + " mission(s) terminée(s) ont des livrables de tâches absents ou trop courts.");
  if (completedWithoutEvidence.length) findings.push(completedWithoutEvidence.length + " mission(s) terminée(s) ont toutes leurs tâches marquées terminées, mais les livrables de tâches ne sont pas entièrement enregistrés ou vérifiables.");
  if (orphanMissionTasks.length) findings.push(orphanMissionTasks.length + " tâche(s) référencent une mission absente du portefeuille.");
  if (unassignedMissions.length) findings.push(unassignedMissions.length + " mission(s) sans direction identifiable après rapprochement avec le responsable IA.");
  if (missionsWithUnknownDepartment.length) findings.push(missionsWithUnknownDepartment.length + " mission(s) référencent une direction absente du référentiel du workspace.");
  if (tasksWithUnknownDepartment.length) findings.push(tasksWithUnknownDepartment.length + " tâche(s) référencent une direction absente du référentiel du workspace.");
  if (assignedMissionCount + unassignedMissions.length !== missions.length) findings.push("Le total des missions affectées et non affectées ne réconcilie pas le portefeuille.");
  if (departmentMissionCount !== assignedMissionCount) findings.push("La ventilation des missions par direction (" + departmentMissionCount + ") ne correspond pas au nombre de missions affectées (" + assignedMissionCount + ").");
  if (departmentTaskCount !== assignedTaskCount) findings.push("La ventilation des tâches par direction (" + departmentTaskCount + ") ne correspond pas au nombre de tâches affectées (" + assignedTaskCount + ").");
  if (taskDepartmentMismatches.length) findings.push(taskDepartmentMismatches.length + " tâche(s) sont rattachées à une direction différente de celle de leur mission.");
  return {
    missionCount: missions.length,
    duplicateMissionIdCount,
    duplicateTaskIdCount,
    duplicateDepartmentIdCount,
    assignedMissionCount,
    departmentMissionCount,
    unassignedMissionCount: unassignedMissions.length,
    unknownDepartmentMissionCount: missionsWithUnknownDepartment.length,
    unknownDepartmentTaskCount: tasksWithUnknownDepartment.length,
    taskCount: tasks.length,
    assignedTaskCount,
    unassignedTaskCount,
    departmentTaskCount,
    taskDepartmentMismatchCount: taskDepartmentMismatches.length,
    completedVerifiedMissionCount: completedVerified.length,
    completedAmbiguousMissionCount: completedAmbiguous.length,
    completedUnidentifiedMissionCount: completedUnidentified.length,
    completedTaskIdentityIssueCount: completedTaskIdentityIssues.length,
    completedInvalidTaskResultStatusCount: completedWithInvalidTaskResultStatus.length,
    completedTaskStatusMismatchCount: completedTaskStatusMismatches.length,
    completedUnverifiedMissionCount,
    completedCertificationMatrix,
    completedVerifiedMissions,
    completedCertificationSummary,
    completedCertificationReasonCountTotal,
    completedCertificationReconciliation,
    completedWithoutEvidenceCount: completedWithoutEvidence.length,
    completedEvidenceCardinalityIssueCount: completedEvidenceCardinalityIssues.length,
    completedEvidenceProgressIssueCount: completedEvidenceProgressIssues.length,
    completedEvidenceDeliverableIssueCount: completedEvidenceDeliverableIssues.length,
    orphanMissionTaskCount: orphanMissionTasks.length,
    completedAmbiguousMissions: completedAmbiguous.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedUnidentifiedMissions: completedUnidentified.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedTaskIdentityIssues: completedTaskIdentityIssues.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithInvalidTaskStatus: completedWithInvalidTaskStatus.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithInvalidTaskResultStatus: completedWithInvalidTaskResultStatus.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedTaskStatusMismatches: completedTaskStatusMismatches.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithBlockedTasks: completedWithBlockedTasks.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithFailedTasks: completedWithFailedTasks.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithCancelledTasks: completedWithCancelledTasks.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedEvidenceCardinalityIssues: completedEvidenceCardinalityIssues.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedEvidenceProgressIssues: completedEvidenceProgressIssues.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedEvidenceDeliverableIssues: completedEvidenceDeliverableIssues.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithoutTasks: completedWithoutTasks.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithIncompleteTasks: completedWithIncompleteTasks.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithoutEvidence: completedWithoutEvidence.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    findings
  };
}


export const COO_CERTIFICATION_REASON_LABELS = {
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
} as const;

export function getCooCertificationReasonLabel(reasonCode: unknown): string {
  const code = typeof reasonCode === "string" ? reasonCode.trim() : "";
  if (!code) return "Motif non renseigné";
  return COO_CERTIFICATION_REASON_LABELS[code as keyof typeof COO_CERTIFICATION_REASON_LABELS] ?? "Motif de certification non reconnu";
}


export function reconcileCooCertificationReportSnapshot(input: {
  summary?: {
    completedMissionCount?: number | null;
    verifiedMissionCount?: number | null;
    unverifiedMissionCount?: number | null;
    reasonCounts?: Record<string, number | null | undefined> | null;
  } | null;
  matrix?: Array<{ id?: string | null; status?: string | null; reasonCode?: string | null }>;
  verifiedMissions?: Array<{ id?: string | null }>;
  reportedReasonCountTotal?: number | null;
  dashboardCompletedMissionCount?: number | null;
  dashboardVerifiedMissionCount?: number | null;
  dashboardUnverifiedMissionCount?: number | null;
  internalReconciliation?: {
    isConsistent?: boolean | null;
    matrixMatchesCompletedCount?: boolean;
    reasonCountsMatch?: boolean;
    verifiedCountMatches?: boolean;
    unverifiedCountMatches?: boolean;
    verifiedListMatches?: boolean;
  } | null;
}): string[] {
  const summary = input.summary ?? {};
  const matrix = Array.isArray(input.matrix) ? input.matrix : [];
  const completedCount = summary.completedMissionCount;
  if (typeof completedCount !== "number" || !Number.isFinite(completedCount)) {
    const hasCertificationSnapshot = matrix.length > 0 || input.internalReconciliation != null ||
      (Array.isArray(input.verifiedMissions) && input.verifiedMissions.length > 0) ||
      (typeof input.reportedReasonCountTotal === "number" && input.reportedReasonCountTotal !== 0);
    return hasCertificationSnapshot ? ["Le snapshot de certification est incomplet : résumé absent ou invalide malgré des données de certification."] : [];
  }
  const reasonCounts = summary.reasonCounts ?? {};
  const reasonTotal = Object.values(reasonCounts).reduce<number>((sum, count) => sum + Number(count ?? 0), 0);
  const mismatches: string[] = [];
  const add = (message: string) => { if (!mismatches.includes(message)) mismatches.push(message); };
  if (input.reportedReasonCountTotal !== undefined && input.reportedReasonCountTotal !== null) {
    if (!Number.isFinite(input.reportedReasonCountTotal)) add("Le total de motifs archivé est invalide.");
    else if (input.reportedReasonCountTotal !== reasonTotal) add("Le total de motifs archivé ne correspond pas au résumé de certification.");
  }

  if (completedCount !== input.dashboardCompletedMissionCount) add("Le nombre de missions terminées du tableau de bord ne correspond pas au total de certification.");
  if (matrix.length !== completedCount) add("La matrice de certification ne contient pas exactement toutes les missions terminées.");
  if (reasonTotal !== completedCount) add("Les motifs de certification ne se réconcilient pas avec le total des missions terminées.");
  const matrixVerified = matrix.filter(row => row.status === "verified").length;
  if (matrixVerified !== summary.verifiedMissionCount) add("Le nombre de lignes vérifiées ne correspond pas au compteur de certification.");
  if (Number(summary.verifiedMissionCount) + Number(summary.unverifiedMissionCount) !== completedCount) add("Les totaux vérifiés/non vérifiés ne se réconcilient pas.");
  if (Number.isFinite(input.dashboardVerifiedMissionCount) && input.dashboardVerifiedMissionCount !== summary.verifiedMissionCount) add("Le compteur de missions vérifiées du tableau de bord ne correspond pas au rapport de certification.");
  if (Number.isFinite(input.dashboardUnverifiedMissionCount) && input.dashboardUnverifiedMissionCount !== summary.unverifiedMissionCount) add("Le compteur de missions non vérifiées du tableau de bord ne correspond pas au rapport de certification.");
  if (input.internalReconciliation?.isConsistent === false) add("Le contrôle interne de cohérence de la matrice de certification a échoué.");

  const matrixReasonCounts: Record<string, number> = {};
  const missionIdCounts = new Map<string, number>();
  for (const row of matrix) {
    const id = typeof row.id === "string" ? row.id.trim() : "";
    const reasonCode = typeof row.reasonCode === "string" ? row.reasonCode.trim() : "";
    const key = reasonCode || "__missing_reason_code__";
    matrixReasonCounts[key] = (matrixReasonCounts[key] ?? 0) + 1;
    if (id) missionIdCounts.set(id, (missionIdCounts.get(id) ?? 0) + 1);
    if (!reasonCode) add("La matrice contient un motif de certification absent.");
    else if (getCooCertificationReasonLabel(reasonCode) === "Motif de certification non reconnu") add("La matrice contient un motif de certification non reconnu.");
    if (row.status !== (reasonCode === "verified" ? "verified" : "unverified")) add("La matrice contient un statut qui ne correspond pas au motif de certification.");
    if (!id && reasonCode !== "mission_id_missing") add("Une mission sans identifiant n'est pas classée mission_id_missing.");
    if (id && reasonCode === "mission_id_missing") add("Une mission identifiée est classée mission_id_missing.");
    if (reasonCode === "mission_id_ambiguous" && !id) add("Une mission classée mission_id_ambiguous n'a pas d'identifiant.");
  }
  for (const [id, count] of missionIdCounts) {
    if (count > 1 && matrix.some(row => (typeof row.id === "string" ? row.id.trim() : "") === id && row.reasonCode !== "mission_id_ambiguous")) {
      add("Un identifiant mission dupliqué n'est pas classé mission_id_ambiguous.");
    }
    if (count === 1 && matrix.some(row => (typeof row.id === "string" ? row.id.trim() : "") === id && row.reasonCode === "mission_id_ambiguous")) {
      add("Une mission classée mission_id_ambiguous n'a pas d'identifiant dupliqué.");
    }
  }
  if (Array.isArray(input.verifiedMissions)) {
    const matrixVerifiedIds = matrix.filter(row => row.status === "verified").map(row => (typeof row.id === "string" ? row.id.trim() : "")).sort((a, b) => a.localeCompare(b));
    const listedVerifiedIds = input.verifiedMissions.map(row => (typeof row.id === "string" ? row.id.trim() : "")).sort((a, b) => a.localeCompare(b));
    if (listedVerifiedIds.some(id => !id) || new Set(listedVerifiedIds).size !== listedVerifiedIds.length ||
      matrixVerifiedIds.length !== listedVerifiedIds.length || matrixVerifiedIds.some((id, index) => id !== listedVerifiedIds[index])) {
      add("La liste des missions vérifiées ne correspond pas à la matrice de certification.");
    }
  }
  const internal = input.internalReconciliation;
  if (internal) {
    const expectedFlags: Record<string, boolean | undefined> = {
      matrixMatchesCompletedCount: matrix.length === completedCount,
      reasonCountsMatch: reasonTotal === completedCount,
      verifiedCountMatches: matrixVerified === summary.verifiedMissionCount,
      unverifiedCountMatches: Number(summary.unverifiedMissionCount) === completedCount - matrixVerified,
      verifiedListMatches: Array.isArray(input.verifiedMissions) ? (() => {
        const matrixIds = matrix.filter(row => row.status === "verified").map(row => (typeof row.id === "string" ? row.id.trim() : "")).sort((a, b) => a.localeCompare(b));
        const listedIds = input.verifiedMissions!.map(row => (typeof row.id === "string" ? row.id.trim() : "")).sort((a, b) => a.localeCompare(b));
        return listedIds.length === matrixIds.length && listedIds.every((id, index) => id === matrixIds[index]);
      })() : undefined,
    };
    const detailedFlags = Object.keys(expectedFlags).filter(key => typeof internal[key as keyof typeof internal] === "boolean" && expectedFlags[key] !== undefined);
    if (detailedFlags.some(key => internal[key as keyof typeof internal] !== expectedFlags[key])) {
      add("Un indicateur interne de réconciliation contredit les contrôles recalculés.");
    }
    const detailedValues = detailedFlags.map(key => internal[key as keyof typeof internal] as boolean);
    if (internal.isConsistent === true && detailedValues.some(value => value === false)) {
      add("Le drapeau interne de cohérence contredit les indicateurs détaillés.");
    }
    if (internal.isConsistent === false && detailedValues.length > 0 && detailedValues.every(value => value === true)) {
      add("Le drapeau interne de cohérence contredit les indicateurs détaillés.");
    }
  }
  const reasonKeys = new Set([...Object.keys(reasonCounts), ...Object.keys(matrixReasonCounts)]);
  if ([...reasonKeys].some(key => Number(reasonCounts[key] ?? 0) !== Number(matrixReasonCounts[key] ?? 0))) {
    add("Les motifs de certification ne correspondent pas à la répartition des lignes de la matrice.");
  }
  return mismatches;
}
