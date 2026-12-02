export type MissionReviewVerdict = "accepted" | "revision_required" | "rejected";
export type MissionReviewFinding = {
  code: string;
  severity: "blocking" | "major" | "minor";
  message: string;
  taskId?: string;
};
export type MissionReviewInput = {
  workspaceId: string;
  missionId: string;
  submittingAgentId: string;
  reviewerAgentId: string;
  expectedTaskIds: readonly string[];
  objective?: string;
  acceptanceCriteria?: readonly string[];
  result: {
    summary?: string;
    analysis?: string;
    deliverables?: readonly string[];
    task_results?: readonly {
      taskId: string;
      status: "done" | "in_progress" | "blocked";
      progressPercent: number;
      blockedReason?: string;
      summary?: string;
      deliverable?: string;
    }[];
  };
};
export type MissionReviewReport = {
  workspaceId: string;
  missionId: string;
  submittingAgentId: string;
  reviewerAgentId: string;
  verdict: MissionReviewVerdict;
  findings: MissionReviewFinding[];
  reviewedAt: string;
  closureEligible: false;
  qualityScore: number;
  qualityChecks: { criterion: string; passed: boolean; detail: string }[];
};

/**
 * Independent, deterministic evidence gate. It evaluates a submitted result;
 * it never changes mission state and never authorizes closure. The caller must
 * persist this report under a distinct reviewer identity and let the COO decide.
 */
export function reviewMissionEvidence(input: MissionReviewInput, now = new Date()): MissionReviewReport {
  if (typeof input.workspaceId !== "string" || !input.workspaceId.trim() ||
      typeof input.missionId !== "string" || !input.missionId.trim()) {
    throw new Error("Workspace and mission scope are required.");
  }
  const submittingAgentId = typeof input.submittingAgentId === "string" ? input.submittingAgentId.trim() : "";
  const reviewerAgentId = typeof input.reviewerAgentId === "string" ? input.reviewerAgentId.trim() : "";
  if (!submittingAgentId || !reviewerAgentId || submittingAgentId === reviewerAgentId) {
    throw new Error("The reviewer must be distinct from the submitting agent.");
  }
  const findings: MissionReviewFinding[] = [];
  const qualityChecks: MissionReviewReport["qualityChecks"] = [];
  const rawExpectedTaskIds: unknown = input.expectedTaskIds;
  const expectedTaskIds = Array.isArray(rawExpectedTaskIds)
    ? rawExpectedTaskIds.map(value => typeof value === "string" ? value.trim() : "")
    : [];
  const uniqueExpectedTaskIds = [...new Set(expectedTaskIds.filter(Boolean))];
  if (!Array.isArray(rawExpectedTaskIds) || expectedTaskIds.some(id => !id) || uniqueExpectedTaskIds.length !== expectedTaskIds.length) {
    findings.push({
      code: "EXPECTED_TASK_IDS_INVALID",
      severity: "blocking",
      message: "Expected task identifiers must be non-empty, unique strings."
    });
  }
  const result = input.result ?? {};
  const summary = typeof result.summary === "string" ? result.summary.trim() : "";
  const analysis = typeof result.analysis === "string" ? result.analysis.trim() : "";
  const deliverables = Array.isArray(result.deliverables) ? result.deliverables : [];
  const evidenceDeliverables = deliverables.filter((item): item is string => typeof item === "string");
  const combinedEvidence = [summary, analysis, ...evidenceDeliverables].join(" ").toLocaleLowerCase();
  const rawObjective: unknown = input.objective;
  if (rawObjective !== undefined && typeof rawObjective !== "string") {
    findings.push({ code: "OBJECTIVE_INVALID", severity: "blocking", message: "The mission objective must be a string." });
  }
  const objective = typeof rawObjective === "string" ? rawObjective : "";
  const objectiveTerms = objective.toLocaleLowerCase().match(/[\\p{L}\\p{N}]{4,}/gu) ?? [];
  const meaningfulTerms = [...new Set(objectiveTerms)].filter(term => !["pour","avec","dans","cette","cela","être","avoir","leur","plus","moins","afin","faire"].includes(term));
  const matchedTerms = meaningfulTerms.filter(term => combinedEvidence.includes(term));
  const rawAcceptanceCriteria: unknown = input.acceptanceCriteria;
  if (rawAcceptanceCriteria !== undefined &&
      (!Array.isArray(rawAcceptanceCriteria) || rawAcceptanceCriteria.some(item => typeof item !== "string"))) {
    findings.push({ code: "ACCEPTANCE_CRITERIA_INVALID", severity: "blocking", message: "Acceptance criteria must be an array of strings." });
  }
  const criteria = Array.isArray(rawAcceptanceCriteria)
    ? rawAcceptanceCriteria.filter((item): item is string => typeof item === "string").map(item => item.trim()).filter(Boolean)
    : [];
  const matchedCriteria = criteria.filter(criterion => {
    const terms = criterion.toLocaleLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
    const significant = terms.filter(term => !["pour","avec","dans","cette","cela","être","avoir","leur","plus","moins","afin","faire"].includes(term));
    return significant.length > 0 && significant.filter(term => combinedEvidence.includes(term)).length / significant.length >= 0.5;
  });
  const objectiveCoverage = meaningfulTerms.length === 0 ? null : matchedTerms.length / meaningfulTerms.length;
  const criteriaCoverage = criteria.length === 0 ? null : matchedCriteria.length / criteria.length;
  qualityChecks.push({criterion:"objective_alignment",passed:(objectiveCoverage === null || objectiveCoverage >= 0.25) && (criteriaCoverage === null || criteriaCoverage === 1),detail:`${matchedTerms.length}/${meaningfulTerms.length} termes de l’objectif et ${matchedCriteria.length}/${criteria.length} critères d’acceptation couverts.`});
  const explicitlyMissingTraceability = /sans\s+(?:aucune?\s+)?(?:références?|sources?|annexes?|pages?|tableaux?)/iu.test(combinedEvidence);
  const hasEvidenceMarkers = !explicitlyMissingTraceability && (/(https?:\/\/|\b(références?|sources?|annexes?|pages?|tableaux?|fichiers?)\b)/iu.test(combinedEvidence));
  qualityChecks.push({criterion:"traceability",passed:hasEvidenceMarkers,detail:hasEvidenceMarkers ? "Au moins un marqueur de traçabilité ou de résultat est présent." : "Aucune référence, source, mesure ou pièce traçable détectée."});
  const hasAnalysisStructure = /\b(faits?|constats?|analyses?|risques?|causes?|impacts?|recommandations?|hypothèses?|limites?|prochaines? étapes?)\b/i.test(analysis);
  qualityChecks.push({criterion:"analytical_depth",passed:hasAnalysisStructure,detail:hasAnalysisStructure ? "L’analyse contient des marqueurs de raisonnement." : "L’analyse ne fait pas apparaître de structure de raisonnement identifiable."});
  if (typeof result.summary !== "string" || result.summary.trim().length < 20) {
    findings.push({ code: "SUMMARY_INSUFFICIENT", severity: "major", message: "The mission summary is missing or too short." });
  }
  if (typeof result.analysis !== "string" || result.analysis.trim().length < 40) {
    findings.push({ code: "ANALYSIS_INSUFFICIENT", severity: "major", message: "The analysis is missing or too short." });
  }
  if (!Array.isArray(result.deliverables) || result.deliverables.length === 0 ||
      result.deliverables.some(item => typeof item !== "string" || item.trim().length < 20)) {
    findings.push({ code: "DELIVERABLES_INSUFFICIENT", severity: "blocking", message: "At least one concrete deliverable is required." });
  }
  const tasks = Array.isArray(result.task_results) ? result.task_results : [];
  const taskEntries = tasks.map(task => ({
    task,
    taskId: task && typeof task.taskId === "string" ? task.taskId.trim() : ""
  }));
  if (taskEntries.some(entry => !entry.taskId)) {
    findings.push({ code: "TASK_RESULT_ID_INVALID", severity: "blocking", message: "Every task result must have a non-empty string identifier." });
  }
  const validTaskEntries = taskEntries.filter(entry => entry.taskId);
  const byId = new Map(validTaskEntries.map(entry => [entry.taskId, entry.task]));
  if (byId.size !== taskEntries.length) {
    findings.push({ code: "DUPLICATE_TASK_RESULT", severity: "blocking", message: "Task results contain duplicate identifiers." });
  }
  for (const taskId of uniqueExpectedTaskIds) {
    const task = byId.get(taskId);
    if (!task) {
      findings.push({ code: "TASK_RESULT_MISSING", severity: "blocking", message: "No result was submitted for an expected task.", taskId });
      continue;
    }
    if (!["done", "in_progress", "blocked"].includes(task.status)) {
      findings.push({ code: "TASK_STATUS_INVALID", severity: "blocking", message: "Task result status is not recognized.", taskId });
    }
    if (!Number.isInteger(task.progressPercent) || task.progressPercent < 0 || task.progressPercent > 100) {
      findings.push({ code: "TASK_PROGRESS_INVALID", severity: "blocking", message: "Task progress must be an integer between 0 and 100.", taskId });
    }
    if (task.status === "done" && (task.progressPercent !== 100 || typeof task.deliverable !== "string" || task.deliverable.trim().length < 20)) {
      findings.push({ code: "TASK_COMPLETION_UNPROVEN", severity: "blocking", message: "A completed task needs 100% progress and a concrete deliverable.", taskId });
    }
    if (task.status === "blocked" && (typeof task.blockedReason !== "string" || !task.blockedReason.trim())) {
      findings.push({ code: "BLOCK_REASON_MISSING", severity: "major", message: "A blocked task must explain the blocker.", taskId });
    }
    if (task.status !== "done") {
      findings.push({ code: "TASK_NOT_COMPLETE", severity: "major", message: "The task is not complete; mission closure is not eligible.", taskId });
    }
  }
  const expectedTaskIdSet = new Set(uniqueExpectedTaskIds);
  for (const entry of validTaskEntries) {
    if (!expectedTaskIdSet.has(entry.taskId)) {
      findings.push({ code: "UNEXPECTED_TASK_RESULT", severity: "major", message: "A task result does not belong to this mission.", taskId: entry.taskId });
    }
  }
  for (const check of qualityChecks) {
    if (!check.passed) findings.push({ code: `QUALITY_${check.criterion.toUpperCase()}`, severity: "major", message: check.detail });
  }
  const qualityScore = Math.round((qualityChecks.filter(x => x.passed).length / Math.max(qualityChecks.length, 1)) * 100);
  const verdict: MissionReviewVerdict = findings.some(x => x.severity === "blocking")
    ? "rejected"
    : findings.length > 0 ? "revision_required" : "accepted";
  return {
    workspaceId: input.workspaceId.trim(),
    missionId: input.missionId.trim(),
    submittingAgentId,
    reviewerAgentId,
    verdict,
    findings,
    reviewedAt: now.toISOString(),
    closureEligible: false,
    qualityScore,
    qualityChecks
  };
}
