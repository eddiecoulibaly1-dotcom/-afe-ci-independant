import { buildCooRequirementCompliance } from "./coo-requirement-compliance.js";
import { evaluateCooMissionReportQuality } from "./coo-mission-report-quality.js";

export type CooFinalReportMission = {
  id: string;
  title?: string | null;
  objective?: string | null;
  status?: string | null;
  department_name?: string | null;
  agent_name?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  due_at?: string | null;
  input_context?: { acceptanceCriteria?: unknown; cooTasks?: Array<{ id?: string; title?: string; objective?: string; acceptanceCriteria?: unknown }> } | null;
  result?: Record<string, unknown> | null;
};
export type CooFinalReportTask = {
  id: string;
  title?: string | null;
  status?: string | null;
  progress_percent?: number | null;
  blocked_reason?: string | null;
  updated_at?: string | null;
};
export type CooFinalReportEvent = {
  id?: string;
  event_type?: string;
  created_at?: string;
  payload?: Record<string, unknown> | null;
};
export type CooFinalReportInput = {
  mission: CooFinalReportMission;
  tasks: CooFinalReportTask[];
  events: CooFinalReportEvent[];
  independentReview?: Record<string, unknown> | null;
  humanDecision?: Record<string, unknown> | null;
  traceId?: string | null;
};
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
}
function objectArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item)) : [];
}
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function listFrom(value: unknown): Array<Record<string, unknown>> {
  return objectArray(value);
}
export function buildCooMissionFinalReport(input: CooFinalReportInput) {
  const { mission, tasks, events } = input;
  const result = mission.result ?? {};
  const submitted = [...events].filter(event => event.event_type === "mission.deliverables.submitted").sort((a,b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0] ?? null;
  const submittedPayload = submitted?.payload ?? {};
  const rawTaskResults = listFrom(result.task_results);
  const taskDeliverables = listFrom(submittedPayload.taskDeliverables);
  const mergedTaskResults = rawTaskResults.length ? rawTaskResults : taskDeliverables;
  const expectedTasks = Array.isArray(mission.input_context?.cooTasks) ? mission.input_context!.cooTasks!.filter(task => typeof task.id === "string" && task.id.trim()) : [];
  const expectedIds = expectedTasks.map(task => String(task.id));
  const resultById = new Map(mergedTaskResults.map(item => [String(item.taskId ?? item.task_id ?? ""), item]));
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const missingTaskResultIds = expectedIds.filter(id => !resultById.has(id));
  const unexpectedTaskResultIds = [...resultById.keys()].filter(id => id && !expectedIds.includes(id));
  const taskResults = mergedTaskResults.map(item => {
    const id = String(item.taskId ?? item.task_id ?? "");
    const task = taskById.get(id);
    return {
      taskId: id,
      title: task?.title ?? expectedTasks.find(expected => String(expected.id) === id)?.title ?? id,
      status: text(item.status) || task?.status || "unknown",
      progressPercent: typeof item.progressPercent === "number" ? item.progressPercent : task?.progress_percent ?? null,
      summary: text(item.summary),
      deliverable: text(item.deliverable),
      blockedReason: text(item.blockedReason) || task?.blocked_reason || "",
      updatedAt: task?.updated_at ?? null
    };
  });
  const deliverables = strings(result.deliverables).length ? strings(result.deliverables) : strings(submittedPayload.deliverables);
  const risks = strings(result.risks).length ? strings(result.risks) : strings(submittedPayload.risks);
  const assumptions = strings(result.assumptions).length ? strings(result.assumptions) : strings(submittedPayload.assumptions);
  const recommendations = strings(result.next_steps).length ? strings(result.next_steps) : strings(submittedPayload.next_steps);
  const reviewVerdict = text(input.independentReview?.verdict) || "not_available";
  const humanDecisionStatus = text(input.humanDecision?.status) || "pending_or_missing";
  const allExpectedResultsDone = expectedIds.length > 0 && missingTaskResultIds.length === 0 && expectedIds.every(id => resultById.get(id)?.status === "done" && Number(resultById.get(id)?.progressPercent) === 100 && text(resultById.get(id)?.deliverable).trim().length >= 20);
  const allOperationalTasksDone = tasks.length > 0 && tasks.every(task => task.status === "done");
  const missionCompleted = mission.status === "completed";
  const reviewAccepted = reviewVerdict === "accepted";
  const humanDecisionAccepted = humanDecisionStatus === "accepted";
  const compliance = buildCooRequirementCompliance({
    objective: mission.objective,
    acceptanceCriteria: mission.input_context?.acceptanceCriteria,
    taskCriteria: expectedTasks.map(task => ({ taskId: String(task.id), taskTitle: task.title, acceptanceCriteria: task.acceptanceCriteria })),
    deliverables, taskResults, analysis: text(result.analysis), summary: text(result.summary)
  });
  const quality = evaluateCooMissionReportQuality({
    summary: text(result.summary), analysis: text(result.analysis), deliverables, risks, assumptions, recommendations,
    taskResults, expectedTaskIds: expectedIds, operationalTasks: tasks.map(task => ({ id: task.id, status: task.status ?? undefined })),
    complianceComplete: compliance.complete, submissionEventPresent: Boolean(submitted)
  });
  const closureVerified = missionCompleted && allExpectedResultsDone && allOperationalTasksDone && deliverables.length > 0 && reviewAccepted && humanDecisionAccepted && compliance.complete && quality.blockingCount === 0;
  const completeness = {
    hasSummary: text(result.summary).trim().length >= 20,
    hasAnalysis: text(result.analysis).trim().length >= 40,
    hasMissionDeliverables: deliverables.length > 0,
    hasRisksSection: Array.isArray(result.risks) || Array.isArray(submittedPayload.risks),
    hasAssumptionsSection: Array.isArray(result.assumptions) || Array.isArray(submittedPayload.assumptions),
    hasRecommendationsSection: Array.isArray(result.next_steps) || Array.isArray(submittedPayload.next_steps),
    expectedTaskCount: expectedIds.length,
    taskResultCount: taskResults.length,
    missingTaskResultIds,
    unexpectedTaskResultIds,
    allExpectedResultsDone,
    allOperationalTasksDone,
    missionCompleted,
    independentReviewAccepted: reviewAccepted,
    humanDecisionAccepted,
    mandatoryRequirementsSatisfied: compliance.complete,
    mandatoryRequirementCount: compliance.mandatoryCount,
    qualityReadyForReview: quality.readyForReview,
    qualityBlockingCount: quality.blockingCount,
    qualityWarningCount: quality.warningCount,
    missingMandatoryRequirementIds: compliance.missingMandatoryIds,
    partialMandatoryRequirementIds: compliance.partialMandatoryIds,
    closureVerified
  };
  const reportContentPresent = text(result.summary).trim().length >= 20 && text(result.analysis).trim().length >= 40 && deliverables.length > 0;
  const reportCoverageIncomplete = (expectedIds.length > 0 && !allExpectedResultsDone) || (tasks.length > 0 && !allOperationalTasksDone) || !compliance.complete || quality.blockingCount > 0;
  const noReportContent = !text(result.summary).trim() && !text(result.analysis).trim() && deliverables.length === 0;
  const status = closureVerified ? "verified" :
    missionCompleted ? "incomplete" :
    noReportContent ? "not_started" :
    !reportContentPresent || reportCoverageIncomplete ? "incomplete" :
    reviewAccepted ? "reviewed" : "submitted";
  return {
    contract: "afe-coo-mission-final-report-v1",
    reportType: "mission_final_report",
    status,
    title: "Rapport final de mission — " + (mission.title ?? mission.id),
    mission: {
      id: mission.id, title: mission.title ?? "Mission sans titre", objective: mission.objective ?? "",
      department: mission.department_name ?? null, agent: mission.agent_name ?? null,
      status: mission.status ?? "unknown", createdAt: mission.created_at ?? null,
      updatedAt: mission.updated_at ?? null, dueAt: mission.due_at ?? null,
      traceId: input.traceId ?? null
    },
    executiveSummary: text(result.summary),
    analysis: text(result.analysis),
    deliverables,
    taskResults,
    compliance,
    quality,
    risks, assumptions, recommendations,
    independentReview: { verdict: reviewVerdict, findings: objectArray(input.independentReview?.findings), qualityScore: input.independentReview?.qualityScore ?? null },
    humanDecision: input.humanDecision ?? null,
    completeness,
    provenance: { submittedEventId: submitted?.id ?? null, submittedAt: submitted?.created_at ?? null, missionResultUpdatedAt: mission.updated_at ?? null },
    statement: closureVerified ? "Clôture opérationnelle vérifiée selon le contrat de rapport." : "Ce rapport consolidé ne constitue pas une décision de clôture; les contrôles et preuves manquants sont explicités."
  };
}
