export type ReportingMission = {
  id: string;
  status: string;
  created_at?: string | null;
  effective_department_id?: string | null;
  agent_id?: string | null;
  title?: string;
  department_name?: string;
  result?: {
    summary?: string;
    analysis?: string;
    deliverables?: unknown[];
    task_results?: Array<{ taskId?: string; status?: string; progressPercent?: number; deliverable?: string; summary?: string }>;
    coo_review?: {
      status?: string;
      closureEligible?: boolean;
      reviewerVerdict?: string;
      decidedBy?: string;
      decidedAt?: string;
      independentReview?: {
        verdict?: string;
        reviewerAgentId?: string;
        submittingAgentId?: string;
        reviewedAt?: string;
        closureEligible?: boolean;
      };
    } | null;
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
function hasAcceptedIndependentReview(mission: ReportingMission): boolean {
  const review = mission.result?.coo_review;
  const independent = review?.independentReview;
  if (independent?.verdict === "accepted" &&
      typeof independent.reviewerAgentId === "string" && independent.reviewerAgentId.trim() &&
      typeof independent.submittingAgentId === "string" && independent.submittingAgentId.trim() &&
      independent.reviewerAgentId !== independent.submittingAgentId &&
      typeof independent.reviewedAt === "string" && Number.isFinite(Date.parse(independent.reviewedAt))) return true;
  return review?.status === "accepted" && review.reviewerVerdict === "accepted" &&
    review.closureEligible === true && typeof review.decidedBy === "string" && review.decidedBy.trim().length > 0 &&
    typeof review.decidedAt === "string" && Number.isFinite(Date.parse(review.decidedAt));
}

function hasHumanClosureDecision(mission: ReportingMission): boolean {
  const decision = mission.result?.coo_review;
  return decision?.status === "accepted" && decision.closureEligible === true &&
    decision.reviewerVerdict === "accepted" && typeof decision.decidedBy === "string" && decision.decidedBy.trim().length > 0 &&
    typeof decision.decidedAt === "string" && Number.isFinite(Date.parse(decision.decidedAt));
}

export function buildCooMissionIntegrityMetrics(missions: ReportingMission[], tasks: ReportingTask[]) {
  const completedMissions = missions.filter(mission => mission.status === "completed");
  const verifiedCompletedMissions = completedMissions.filter(mission => isMissionClosureVerified(mission, tasks.filter(task => task.mission_id === mission.id)));
  const activeTasks = tasks.filter(task => task.status !== "cancelled");
  const completedTasks = activeTasks.filter(task => task.status === "done");
  const tasksByMission = new Map<string, ReportingTask[]>();
  for (const task of tasks) {
    if (!task.mission_id) continue;
    const linked = tasksByMission.get(task.mission_id) ?? [];
    linked.push(task);
    tasksByMission.set(task.mission_id, linked);
  }
  const evidenceCompleteTaskIds = new Set<string>();
  const independentlyReviewedTaskIds = new Set<string>();
  for (const mission of missions) {
    const results = Array.isArray(mission.result?.task_results) ? mission.result.task_results : [];
    const resultById = new Map<string, typeof results[number]>();
    const duplicateResultIds = new Set<string>();
    for (const result of results) {
      if (typeof result.taskId !== "string") continue;
      if (resultById.has(result.taskId)) duplicateResultIds.add(result.taskId);
      else resultById.set(result.taskId, result);
    }
    const reviewAccepted = hasAcceptedIndependentReview(mission);
    for (const task of tasksByMission.get(mission.id) ?? []) {
      if (task.status !== "done") continue;
      const evidence = resultById.get(task.id);
      if (!duplicateResultIds.has(task.id) && evidence?.status === "done" && Number(evidence.progressPercent) === 100 &&
          typeof evidence.deliverable === "string" && evidence.deliverable.trim().length >= 20) {
        evidenceCompleteTaskIds.add(task.id);
        if (reviewAccepted) independentlyReviewedTaskIds.add(task.id);
      }
    }
  }
  const completedTaskCount = completedTasks.length;
  const verifiedTaskDeliverableCount = completedTasks.filter(task => independentlyReviewedTaskIds.has(task.id)).length;
  const taskEvidenceCompleteCount = completedTasks.filter(task => evidenceCompleteTaskIds.has(task.id)).length;
  return {
    totalMissionCount: missions.length,
    administrativeCompletedMissionCount: completedMissions.length,
    administrativeMissionClosureRate: missions.length ? Math.round(completedMissions.length / missions.length * 100) : null,
    verifiedCompletedMissionCount: verifiedCompletedMissions.length,
    unverifiedCompletedMissionCount: completedMissions.length - verifiedCompletedMissions.length,
    verifiedOperationalCompletionRate: missions.length ? Math.round(verifiedCompletedMissions.length / missions.length * 100) : null,
    completedMissionVerificationRate: completedMissions.length ? Math.round(verifiedCompletedMissions.length / completedMissions.length * 100) : null,
    totalTaskCount: tasks.length,
    activeTaskCount: activeTasks.length,
    completedTaskCount,
    openTaskCount: activeTasks.length - completedTaskCount,
    cancelledTaskCount: tasks.length - activeTasks.length,
    taskCompletionRate: activeTasks.length ? Math.round(completedTaskCount / activeTasks.length * 100) : null,
    taskEvidenceCompleteCount,
    taskEvidenceCompletenessRate: completedTaskCount ? Math.round(taskEvidenceCompleteCount / completedTaskCount * 100) : null,
    verifiedTaskDeliverableCount,
    deliverableVerificationRate: completedTaskCount ? Math.round(verifiedTaskDeliverableCount / completedTaskCount * 100) : null
  };
}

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
  const integrityMetrics = buildCooMissionIntegrityMetrics(missions, tasks);
  const activeTasks = tasks.filter(t => t.status !== "cancelled");
  const completedTaskCount = integrityMetrics.completedTaskCount;
  const openTaskCount = integrityMetrics.openTaskCount;
  const cancelledTaskCount = integrityMetrics.cancelledTaskCount;
  const taskCompletionRate = integrityMetrics.taskCompletionRate;
  const unverifiedCompletedMissions = missions.filter(m => m.status === "completed").map(m => {
    const linkedTasks = tasks.filter(t => t.mission_id === m.id);
    const issue = getMissionClosureIntegrityIssue(m, linkedTasks);
    return issue ? { id: m.id, title: m.title || "Mission non nommée", department: m.department_name || "Direction non renseignée", issue, linkedTaskCount: linkedTasks.length } : null;
  }).filter((item): item is NonNullable<typeof item> => item !== null);
  const reportedRiskPattern = /risque|menace|exposition|vuln[eé]rabilit|incertitude|fragilit|mitigation|d[eé]pendance|perte|retard|concentration|non.?conformit[eé]|impact n[eé]gatif/i;
  const reportedRisks = uniqueEvidence.filter(item => reportedRiskPattern.test(item.deliverable)).map(item => ({ ...item, classification: "reported-risk-mention", requiresValidation: true }));
  const recommendations = [
    ...(unverifiedCompletedMissions.length ? ["Reprendre les missions déclarées terminées mais non vérifiées; exiger des tâches et des livrables de preuve avant toute clôture opérationnelle."] : []),
    ...(openTaskCount ? ["Suivre l'avancement des tâches ouvertes et confirmer les responsables, échéances et preuves de réalisation."] : []),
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
  const allMissionsTerminalAndVerified = missions.length > 0 && missions.every(m => m.status === "cancelled" || isMissionClosureVerified(m, tasks.filter(t => t.mission_id === m.id)));
  const readinessStatus = cashflowPlan.structuredPlanValidated && projectionPlan.validated && blockedTasks.length === 0 && overdueTasks.length === 0 && pendingApprovals.length === 0 && criticalAlerts.length === 0 && activeTasks.length > 0 && openTaskCount === 0 && unverifiedCompletedMissions.length === 0 && allMissionsTerminalAndVerified && integrityMetrics.deliverableVerificationRate === 100 ? "review-ready" : "incomplete";
  return {
    analysisPerformed: uniqueEvidence,
    projections: projectionEvidence,
    cashflow: financialEvidence,
    cashflowPlan,
    projectionPlan,
    riskZones: {
      taskProgress: { totalTaskCount: tasks.length, activeTaskCount: activeTasks.length, completedTaskCount, openTaskCount, cancelledTaskCount, completionRate: taskCompletionRate, taskEvidenceCompletenessRate: integrityMetrics.taskEvidenceCompletenessRate, deliverableVerificationRate: integrityMetrics.deliverableVerificationRate, verifiedTaskDeliverableCount: integrityMetrics.verifiedTaskDeliverableCount },
      unverifiedCompletedMissions,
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
      completedTaskCount,
      openTaskCount,
      taskCompletionRate,
      taskEvidenceCompletenessRate: integrityMetrics.taskEvidenceCompletenessRate,
      deliverableVerificationRate: integrityMetrics.deliverableVerificationRate,
      verifiedTaskDeliverableCount: integrityMetrics.verifiedTaskDeliverableCount,
      unverifiedCompletedMissionCount: unverifiedCompletedMissions.length,
      administrativeMissionClosureRate: integrityMetrics.administrativeMissionClosureRate,
      verifiedOperationalCompletionRate: integrityMetrics.verifiedOperationalCompletionRate,
      status: readinessStatus,
      limitations: ["Les éléments financiers et projections retrouvés sont des preuves narratives; aucun plan de trésorerie structuré ou scénario chiffré n'est réputé validé.", "Les chiffres doivent être rapprochés des sources et hypothèses avant engagement."]
    }
  };
}

function hasCompleteTaskEvidence(mission: ReportingMission, tasks: ReportingTask[]): boolean {
  const taskResults = mission.result?.task_results;
  if (!Array.isArray(taskResults) || taskResults.length !== tasks.length) return false;
  const evidenceById = new Map<string, { status?: string; progressPercent?: number; deliverable?: string }>();
  for (const result of taskResults) {
    const id = typeof result?.taskId === "string" ? result.taskId.trim() : "";
    if (!id || evidenceById.has(id)) return false;
    evidenceById.set(id, result);
  }
  return tasks.every(task => {
    const evidence = evidenceById.get(task.id);
    return evidence?.status === "done" && Number(evidence.progressPercent) === 100 &&
      typeof evidence.deliverable === "string" && evidence.deliverable.trim().length >= 20;
  });
}

export type MissionClosureIntegrityIssue = "no_tasks" | "incomplete_tasks" | "missing_evidence" | "missing_review" | "missing_coo_decision";

export function getMissionClosureIntegrityIssue(mission: ReportingMission, tasks: ReportingTask[]): MissionClosureIntegrityIssue | null {
  if (mission.status !== "completed") return null;
  if (tasks.length === 0) return "no_tasks";
  if (tasks.some(task => task.status !== "done")) return "incomplete_tasks";
  if (!hasCompleteTaskEvidence(mission, tasks)) return "missing_evidence";
  if (!hasAcceptedIndependentReview(mission)) return "missing_review";
  if (!hasHumanClosureDecision(mission)) return "missing_coo_decision";
  return null;
}

export function isMissionClosureVerified(mission: ReportingMission, tasks: ReportingTask[]): boolean {
  return mission.status === "completed" && getMissionClosureIntegrityIssue(mission, tasks) === null;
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
  return reportType + ":v5:" + startMs + ":" + endMs;
}
export function resolveTaskDepartmentId(
  task: { department_id?: string | null },
  mission?: { effective_department_id?: string | null } | null,
  agent?: { department_id?: string | null } | null
): string | null {
  return task.department_id || mission?.effective_department_id || agent?.department_id || null;
}
export function buildCooDataQuality(
  missions: ReportingMission[],
  tasks: ReportingTask[],
  departmentPerformance: DepartmentPerformance[]
) {
  const tasksByMission = new Map<string, ReportingTask[]>();
  for (const task of tasks) {
    if (!task.mission_id) continue;
    const linked = tasksByMission.get(task.mission_id) ?? [];
    linked.push(task);
    tasksByMission.set(task.mission_id, linked);
  }
  const completed = missions.filter(m => m.status === "completed");
  const completedWithoutTasks = completed.filter(m => !(tasksByMission.get(m.id)?.length));
  const completedWithIncompleteTasks = completed.filter(m => {
    const linked = tasksByMission.get(m.id) ?? [];
    return linked.length > 0 && linked.some(t => t.status !== "done");
  });
  const completedVerified = completed.filter(m => isMissionClosureVerified(m, tasksByMission.get(m.id) ?? []));
  const completedWithoutEvidence = completed.filter(m => getMissionClosureIntegrityIssue(m, tasksByMission.get(m.id) ?? []) === "missing_evidence");
  const completedWithoutReview = completed.filter(m => getMissionClosureIntegrityIssue(m, tasksByMission.get(m.id) ?? []) === "missing_review");
  const completedWithoutCooDecision = completed.filter(m => getMissionClosureIntegrityIssue(m, tasksByMission.get(m.id) ?? []) === "missing_coo_decision");
  const missionIds = new Set(missions.map(m => m.id));
  const orphanMissionTasks = tasks.filter(t => Boolean(t.mission_id) && !missionIds.has(t.mission_id as string));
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
  const missionById = new Map(missions.map(m => [m.id, m]));
  const taskDepartmentMismatches = tasks.filter(t => {
    const mission = t.mission_id ? missionById.get(t.mission_id) : null;
    return Boolean(mission?.effective_department_id && t.effective_department_id && mission.effective_department_id !== t.effective_department_id);
  });
  const findings: string[] = [];
  const integrityMetrics = buildCooMissionIntegrityMetrics(missions, tasks);
  const activeTasks = tasks.filter(t => t.status !== "cancelled");
  const completedTaskCount = integrityMetrics.completedTaskCount;
  const openTaskCount = integrityMetrics.openTaskCount;
  const cancelledTaskCount = integrityMetrics.cancelledTaskCount;
  const taskCompletionRate = integrityMetrics.taskCompletionRate;
  const unverifiedCompletedMissions = completed.filter(m => {
    const linked = tasksByMission.get(m.id) ?? [];
    return getMissionClosureIntegrityIssue(m, linked) !== null;
  }).map(m => {
    const linked = tasksByMission.get(m.id) ?? [];
    return { id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée", issue: getMissionClosureIntegrityIssue(m, linked), linkedTaskCount: linked.length };
  });
  if (activeTasks.length > 0 && completedTaskCount === 0) findings.push("Aucune tâche opérationnelle achevée : " + openTaskCount + " tâche(s) active(s) restent ouvertes (taux d'achèvement : 0 %).");
  if (completedWithoutTasks.length) findings.push(completedWithoutTasks.length + " mission(s) terminée(s) sans tâche opérationnelle associée : exécution non démontrée par le registre des tâches.");
  if (completedWithIncompleteTasks.length) findings.push(completedWithIncompleteTasks.length + " mission(s) terminée(s) possèdent des tâches non terminées : clôture incohérente.");
  if (completedWithoutEvidence.length) findings.push(completedWithoutEvidence.length + " mission(s) terminée(s) ont toutes leurs tâches marquées terminées, mais les livrables de tâches ne sont pas entièrement enregistrés ou vérifiables.");
  if (completedWithoutReview.length) findings.push(completedWithoutReview.length + " mission(s) terminée(s) ne disposent pas d'une revue indépendante acceptée et traçable.");
  if (completedWithoutCooDecision.length) findings.push(completedWithoutCooDecision.length + " mission(s) terminée(s) ne disposent pas d'une décision de clôture DG/COO acceptée, datée et attribuée.");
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
    assignedMissionCount,
    departmentMissionCount,
    unassignedMissionCount: unassignedMissions.length,
    unknownDepartmentMissionCount: missionsWithUnknownDepartment.length,
    unknownDepartmentTaskCount: tasksWithUnknownDepartment.length,
    taskCount: tasks.length,
    completedTaskCount,
    openTaskCount,
    cancelledTaskCount,
    taskCompletionRate,
    administrativeCompletedMissionCount: integrityMetrics.administrativeCompletedMissionCount,
    administrativeMissionClosureRate: integrityMetrics.administrativeMissionClosureRate,
    verifiedCompletedMissionCount: integrityMetrics.verifiedCompletedMissionCount,
    unverifiedCompletedMissionCount: integrityMetrics.unverifiedCompletedMissionCount,
    verifiedOperationalCompletionRate: integrityMetrics.verifiedOperationalCompletionRate,
    completedMissionVerificationRate: integrityMetrics.completedMissionVerificationRate,
    taskEvidenceCompleteCount: integrityMetrics.taskEvidenceCompleteCount,
    taskEvidenceCompletenessRate: integrityMetrics.taskEvidenceCompletenessRate,
    verifiedTaskDeliverableCount: integrityMetrics.verifiedTaskDeliverableCount,
    deliverableVerificationRate: integrityMetrics.deliverableVerificationRate,
    unverifiedCompletedMissions,
    assignedTaskCount,
    unassignedTaskCount,
    departmentTaskCount,
    taskDepartmentMismatchCount: taskDepartmentMismatches.length,
    completedVerifiedMissionCount: completedVerified.length,
    completedWithoutEvidenceCount: completedWithoutEvidence.length,
    orphanMissionTaskCount: orphanMissionTasks.length,
    completedWithoutTasks: completedWithoutTasks.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithIncompleteTasks: completedWithIncompleteTasks.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithoutEvidence: completedWithoutEvidence.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithoutReview: completedWithoutReview.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    completedWithoutCooDecision: completedWithoutCooDecision.map(m => ({ id: m.id, title: m.title ?? "", department: m.department_name ?? "Non affectée" })),
    findings
  };
}
