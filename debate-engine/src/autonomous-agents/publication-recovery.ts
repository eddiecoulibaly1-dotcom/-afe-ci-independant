export type PublicationRecoveryScope = { missionId: string; workspaceId: string; submittingAgentId: string };

export type PublicationRecoveryMission = {
  id?: unknown;
  workspace_id?: unknown;
  agent_id?: unknown;
  department_id?: unknown;
  created_by?: unknown;
  input_context?: Record<string, unknown> | null;
  status?: unknown;
  lease_token?: unknown;
  lease_expires_at?: unknown;
  progress_percent?: unknown;
  blocked_reason?: unknown;
  updated_at?: unknown;
  result?: Record<string, unknown> | null;
};

export type PublicationRecoveryEvent = {
  mission_id?: unknown;
  workspace_id?: unknown;
  event_type?: unknown;
  created_at?: unknown;
  payload?: Record<string, unknown> | null;
};

export type RecoveredPublication = {
  complete: boolean;
  publicationId: string;
  blockedCount: number;
  progressPercent: number;
};

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonicalJson(record[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}
function sameJson(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}
function hasExactKeys(value: unknown, expected: readonly string[]): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}
function validAuditTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && Number.isFinite(Date.parse(value));
}
function sameTimestamp(left: unknown, right: unknown): boolean {
  return validAuditTimestamp(left) && validAuditTimestamp(right) && Date.parse(left) === Date.parse(right);
}
function validateTaskSnapshot(result: Record<string, unknown>, complete: boolean, mission: PublicationRecoveryMission): {
  blockedCount: number; incompleteCount: number; progressPercent: number; incompleteTaskTitles: string[] | null; expectedTaskIds: Set<string>; expectedTaskTitles: Map<string, string>; expectedTaskDescriptions: Map<string, string>; expectedTaskKeys: Map<string, string | null>; expectedTaskPriorities: Map<string, number>; expectedTaskDueDates: Map<string, string | null>;
} | null {
  const expectedTasks = mission.input_context?.cooTasks;
  if (!Array.isArray(expectedTasks) || !Array.isArray(result.task_results)) return null;
  const tasks = result.task_results as Array<Record<string, unknown>>;
  let blockedCount = 0, incompleteCount = 0, sumProgress = 0;
  const seenTaskIds = new Set<string>();
  const expectedTaskIds = new Set<string>();
  const expectedTitles = new Map<string, string>();
  const expectedDescriptions = new Map<string, string>();
  const expectedTaskKeys = new Map<string, string | null>();
  const expectedTaskPriorities = new Map<string, number>();
  const expectedTaskDueDates = new Map<string, string | null>();
  const seenTaskKeys = new Set<string>();
  for (const expected of expectedTasks) {
    if (!expected || typeof expected !== "object" || Array.isArray(expected)) return null;
    const item = expected as Record<string, unknown>;
    if (typeof item.id !== "string" || !item.id.trim() || expectedTaskIds.has(item.id)) return null;
    expectedTaskIds.add(item.id);
    if (typeof item.title !== "string" || !item.title.trim() ||
        (item.description !== undefined && item.description !== null && typeof item.description !== "string") ||
        (item.taskKey !== undefined && item.taskKey !== null && (typeof item.taskKey !== "string" || !item.taskKey.trim())) ||
        (item.priority !== undefined && (typeof item.priority !== "number" || !Number.isInteger(item.priority) || item.priority < 1 || item.priority > 5)) ||
        (item.dueAt !== undefined && item.dueAt !== null && (typeof item.dueAt !== "string" || !validAuditTimestamp(item.dueAt)))) return null;
    const taskKey = typeof item.taskKey === "string" ? item.taskKey : null;
    if (taskKey !== null && seenTaskKeys.has(taskKey)) return null;
    if (taskKey !== null) seenTaskKeys.add(taskKey);
    expectedTitles.set(item.id, item.title);
    expectedDescriptions.set(item.id, typeof item.description === "string" ? item.description : "");
    expectedTaskKeys.set(item.id, taskKey);
    if (typeof item.priority === "number") expectedTaskPriorities.set(item.id, item.priority);
    if (item.dueAt !== undefined) expectedTaskDueDates.set(item.id, typeof item.dueAt === "string" ? item.dueAt : null);
  }
  if (tasks.length !== expectedTaskIds.size) return null;
  for (const task of tasks) {
    if (!task || !hasExactKeys(task, ["taskId", "status", "progressPercent", "blockedReason", "summary", "deliverable"]) ||
        typeof task.taskId !== "string" || !task.taskId.trim() || seenTaskIds.has(task.taskId) ||
        !["done", "in_progress", "blocked"].includes(String(task.status)) ||
        typeof task.progressPercent !== "number" || !Number.isInteger(task.progressPercent) || task.progressPercent < 0 || task.progressPercent > 100 ||
        typeof task.blockedReason !== "string" || typeof task.summary !== "string" || task.summary.trim().length < 10 || typeof task.deliverable !== "string") return null;
    if (!expectedTaskIds.has(task.taskId)) return null;
    seenTaskIds.add(task.taskId);
    const progress = task.progressPercent;
    sumProgress += progress;
    if (task.status === "done") {
      if (progress !== 100 || task.blockedReason.trim() !== "" || task.summary.trim().length < 20 || task.deliverable.trim().length < 20) return null;
    } else {
      if (progress >= 100) return null;
      incompleteCount++;
      if (task.status === "blocked") {
        if (!task.blockedReason.trim()) return null;
        blockedCount++;
      } else if (task.blockedReason.trim() !== "") return null;
    }
  }
  if (seenTaskIds.size !== expectedTaskIds.size || [...expectedTaskIds].some(id => !seenTaskIds.has(id))) return null;
  const progressPercent = tasks.length ? Math.round(sumProgress / tasks.length) : 100;
  if (complete) {
    if (incompleteCount !== 0 || blockedCount !== 0 || progressPercent !== 100 || Number(mission.progress_percent) !== 100 ||
        (result.blocked_task_count !== undefined && Number(result.blocked_task_count) !== 0) ||
        (result.mission_progress_percent !== undefined && Number(result.mission_progress_percent) !== 100) ||
        mission.blocked_reason !== COMPLETE_SUBMISSION_REASON) return null;
  } else {
    if (incompleteCount === 0 || Number(result.blocked_task_count) !== blockedCount ||
        Number(result.mission_progress_percent) !== progressPercent || Number(mission.progress_percent) !== progressPercent) return null;
  }
  const taskById = new Map(tasks.map(task => [task.taskId, task]));
  const incompleteTaskTitles = expectedTasks
    .map(expected => expected as Record<string, unknown>)
    .filter(expected => taskById.get(String(expected.id))?.status !== "done")
    .map(expected => expectedTitles.get(String(expected.id)) ?? "");
  return { blockedCount, incompleteCount, progressPercent, incompleteTaskTitles, expectedTaskIds, expectedTaskTitles: expectedTitles, expectedTaskDescriptions: expectedDescriptions, expectedTaskKeys, expectedTaskPriorities, expectedTaskDueDates };
}
function validateOperationalTaskEvidence(
  mission: PublicationRecoveryMission,
  taskSnapshot: { expectedTaskIds: Set<string>; expectedTaskTitles: Map<string, string>; expectedTaskDescriptions: Map<string, string>; expectedTaskKeys: Map<string, string | null>; expectedTaskPriorities: Map<string, number>; expectedTaskDueDates: Map<string, string | null> },
  rows: unknown,
  publicationId: string,
  publishedAt: string,
): boolean {
  if (!Array.isArray(rows) || rows.length > 500 || rows.length !== taskSnapshot.expectedTaskIds.size ||
      !Array.isArray(mission.result?.task_results) || mission.result.task_results.length !== taskSnapshot.expectedTaskIds.size) return false;
  const rowById = new Map<string, Record<string, unknown>>();
  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== "object" || Array.isArray(rawRow)) return false;
    const row = rawRow as Record<string, unknown>;
    if (!hasExactKeys(row, ["id", "workspace_id", "mission_id", "department_id", "assigned_agent_id", "coo_task_key", "created_by", "created_at", "priority", "due_at", "title", "description", "status", "progress_percent", "blocked_reason", "completed_at", "updated_at", "completion_exception_reason", "completion_evidence"]) ||
        typeof row.id !== "string" || !row.id.trim() || rowById.has(row.id) ||
        row.workspace_id !== mission.workspace_id || row.mission_id !== mission.id ||
        row.department_id !== mission.department_id || row.assigned_agent_id !== mission.agent_id ||
        (mission.created_by != null && (typeof mission.created_by !== "string" || !mission.created_by.trim() || row.created_by !== mission.created_by))) return false;
    rowById.set(row.id, row);
  }
  for (const rawTask of mission.result.task_results as Array<Record<string, unknown>>) {
    if (!rawTask || typeof rawTask.taskId !== "string" || !taskSnapshot.expectedTaskIds.has(rawTask.taskId)) return false;
    const row = rowById.get(rawTask.taskId);
    if (!row || row.title !== taskSnapshot.expectedTaskTitles.get(rawTask.taskId) ||
        row.description !== taskSnapshot.expectedTaskDescriptions.get(rawTask.taskId) ||
        row.coo_task_key !== taskSnapshot.expectedTaskKeys.get(rawTask.taskId) ||
        typeof row.priority !== "number" || !Number.isInteger(row.priority) || row.priority < 1 || row.priority > 5 ||
        (taskSnapshot.expectedTaskPriorities.has(rawTask.taskId) && row.priority !== taskSnapshot.expectedTaskPriorities.get(rawTask.taskId)) ||
        (row.due_at !== null && !validAuditTimestamp(row.due_at)) ||
        (taskSnapshot.expectedTaskDueDates.has(rawTask.taskId) && (taskSnapshot.expectedTaskDueDates.get(rawTask.taskId) === null
          ? row.due_at !== null
          : !validAuditTimestamp(row.due_at) || !sameTimestamp(row.due_at, taskSnapshot.expectedTaskDueDates.get(rawTask.taskId))))) return false;
    if (!validAuditTimestamp(row.created_at) || Date.parse(row.created_at) > Date.parse(publishedAt) ||
        !validAuditTimestamp(row.updated_at) || !sameTimestamp(row.updated_at, publishedAt) ||
        row.completion_exception_reason !== null) return false;
    if (row.status !== rawTask.status ||
        typeof row.progress_percent !== "number" || !Number.isInteger(row.progress_percent) ||
        row.progress_percent < 0 || row.progress_percent > 100 || row.progress_percent !== rawTask.progressPercent) return false;
    if (rawTask.status === "blocked") {
      if (typeof rawTask.blockedReason !== "string" || !rawTask.blockedReason.trim() ||
          row.blocked_reason !== rawTask.blockedReason.slice(0, 3000)) return false;
    } else if (row.blocked_reason !== null) return false;
    if (rawTask.status === "done") {
      if (!validAuditTimestamp(row.completed_at) || !sameTimestamp(row.completed_at, publishedAt)) return false;
    } else if (row.completed_at !== null) return false;

    const evidence = row.completion_evidence;
    if (rawTask.status === "done") {
      if (!hasExactKeys(evidence, ["source", "workspaceId", "missionId", "taskId", "publicationId", "summary", "deliverable", "submittedAt"])) return false;
      const evidenceRecord = evidence as Record<string, unknown>;
      if (evidenceRecord.source !== "coo_agent_result" || evidenceRecord.workspaceId !== mission.workspace_id ||
          evidenceRecord.missionId !== mission.id || evidenceRecord.taskId !== rawTask.taskId || evidenceRecord.publicationId !== publicationId ||
          evidenceRecord.summary !== rawTask.summary || evidenceRecord.deliverable !== rawTask.deliverable ||
          !validAuditTimestamp(evidenceRecord.submittedAt) || !sameTimestamp(evidenceRecord.submittedAt, publishedAt)) return false;
    } else if (evidence != null) {
      if (typeof evidence !== "object" || Array.isArray(evidence) || (evidence as Record<string, unknown>).publicationId === publicationId) return false;
    }
  }
  return true;
}

function validateDeliverablesPayload(result: Record<string, unknown>, payload: Record<string, unknown>): boolean {
  if (!hasExactKeys(payload, ["publicationId", "summary", "analysis", "deliverables", "taskDeliverables", "risks", "assumptions"])) return false;
  const taskResults = Array.isArray(result.task_results) ? result.task_results as Array<Record<string, unknown>> : null;
  if (!taskResults || typeof result.summary !== "string" || result.summary.trim().length < 20 ||
      typeof result.analysis !== "string" || result.analysis.trim().length < 40 ||
      !Array.isArray(result.deliverables) || result.deliverables.length === 0 ||
      result.deliverables.some(item => typeof item !== "string" || item.trim().length < 20 || /^(fait|terminé|ok|done|aucun)$/i.test(item.trim())) ||
      !Array.isArray(result.next_steps) || result.next_steps.length === 0 ||
      result.next_steps.some(item => typeof item !== "string" || item.trim().length < 10) ||
      !Array.isArray(result.risks) || result.risks.some(item => typeof item !== "string" || !item.trim()) ||
      !Array.isArray(result.assumptions) || result.assumptions.some(item => typeof item !== "string" || !item.trim())) return false;
  const expectedTaskDeliverables = taskResults.map(task => ({
    taskId: task.taskId, status: task.status, deliverable: task.deliverable, summary: task.summary,
  }));
  return payload.summary === result.summary && payload.analysis === result.analysis &&
    sameJson(payload.deliverables, result.deliverables) &&
    sameJson(payload.risks, result.risks) &&
    sameJson(payload.assumptions, result.assumptions) &&
    sameJson(payload.taskDeliverables, expectedTaskDeliverables);
}
function validVerdict(value: unknown): value is "accepted" | "revision_required" | "rejected" {
  return value === "accepted" || value === "revision_required" || value === "rejected";
}
function combinedReviewVerdict(deterministic: unknown, semantic: unknown): "accepted" | "revision_required" | "rejected" | null {
  if (!validVerdict(deterministic) || !validVerdict(semantic)) return null;
  if (deterministic === "rejected" || semantic === "rejected") return "rejected";
  if (deterministic === "revision_required" || semantic === "revision_required") return "revision_required";
  return "accepted";
}
function validDeterministicFinding(finding: unknown): finding is Record<string, unknown> {
  if (!finding || typeof finding !== "object" || Array.isArray(finding)) return false;
  const item = finding as Record<string, unknown>;
  const keys = Object.keys(item);
  return keys.every(key => ["code", "severity", "message", "taskId"].includes(key)) &&
    typeof item.code === "string" && item.code.trim().length > 0 &&
    ["blocking", "major", "minor"].includes(String(item.severity)) &&
    typeof item.message === "string" && item.message.trim().length > 0 &&
    (item.taskId === undefined || (typeof item.taskId === "string" && item.taskId.trim().length > 0));
}
function buildRecoveryEvidenceSources(result: Record<string, unknown>): Map<string, string> | null {
  if (typeof result.summary !== "string" || typeof result.analysis !== "string" ||
      !Array.isArray(result.deliverables) || result.deliverables.some(item => typeof item !== "string") ||
      !Array.isArray(result.task_results)) return null;
  const sources = new Map<string, string>([
    ["mission.summary", result.summary],
    ["mission.analysis", result.analysis],
  ]);
  (result.deliverables as string[]).forEach((text, index) => sources.set(`mission.deliverable.${index + 1}`, text));
  const seenTaskIds = new Set<string>();
  for (const rawTask of result.task_results as Array<Record<string, unknown>>) {
    if (!rawTask || typeof rawTask !== "object" || typeof rawTask.taskId !== "string" || !rawTask.taskId.trim() || seenTaskIds.has(rawTask.taskId)) return null;
    seenTaskIds.add(rawTask.taskId);
    for (const [field, suffix] of [["summary", "summary"], ["deliverable", "deliverable"], ["blockedReason", "blocked_reason"]] as const) {
      const value = rawTask[field];
      if (value !== undefined && value !== null && typeof value !== "string") return null;
      if (typeof value === "string" && value) sources.set(`task.${rawTask.taskId}.${suffix}`, value);
    }
  }
  return sources;
}
function validateDeterministicGateConsistency(gate: Record<string, unknown>, publishedAt: string, expectedTaskIds: Set<string>): boolean {
  if (!hasExactKeys(gate, ["workspaceId", "missionId", "submittingAgentId", "reviewerAgentId", "verdict", "findings", "reviewedAt", "closureEligible", "qualityScore", "qualityChecks"]) ||
      !Array.isArray(gate.findings) || !gate.findings.every(validDeterministicFinding) || !Array.isArray(gate.qualityChecks)) return false;
  const checks = gate.qualityChecks as Array<Record<string, unknown>>;
  const criteria = new Set<string>();
  let passedCount = 0;
  for (const rawCheck of checks) {
    if (!rawCheck || typeof rawCheck !== "object" || Array.isArray(rawCheck) ||
        !hasExactKeys(rawCheck, ["criterion", "passed", "detail"]) ||
        typeof rawCheck.criterion !== "string" || !rawCheck.criterion.trim() || criteria.has(rawCheck.criterion) ||
        typeof rawCheck.passed !== "boolean" || typeof rawCheck.detail !== "string" || !rawCheck.detail.trim()) return false;
    criteria.add(rawCheck.criterion);
    if (rawCheck.passed) passedCount++;
  }
  const expectedScore = Math.round(passedCount / Math.max(checks.length, 1) * 100);
  if (gate.qualityScore !== expectedScore) return false;
  const gateReviewedAt = gate.reviewedAt;
  if (typeof gateReviewedAt !== "string" || !Number.isFinite(Date.parse(gateReviewedAt)) ||
      new Date(gateReviewedAt).toISOString() !== gateReviewedAt || Date.parse(gateReviewedAt) > Date.parse(publishedAt)) return false;
  const failedChecks = checks.filter(check => check.passed === false);
  for (const check of failedChecks) {
    const code = `QUALITY_${String(check.criterion).toUpperCase()}`;
    const matching = (gate.findings as Array<Record<string, unknown>>).filter(finding => finding.code === code);
    if (matching.length !== 1 || matching[0].severity !== "major" || matching[0].message !== check.detail) return false;
  }
  for (const finding of gate.findings as Array<Record<string, unknown>>) {
    if (typeof finding.code === "string" && finding.code.startsWith("QUALITY_")) {
      const check = failedChecks.find(item => `QUALITY_${String(item.criterion).toUpperCase()}` === finding.code);
      if (!check || finding.severity !== "major" || finding.message !== check.detail) return false;
    }
  }
  if ((gate.findings as Array<Record<string, unknown>>).some(finding => finding.taskId !== undefined && !expectedTaskIds.has(String(finding.taskId)))) return false;
  const expectedVerdict = gate.findings.some(finding => finding.severity === "blocking") ? "rejected" :
    gate.findings.length > 0 ? "revision_required" : "accepted";
  return gate.verdict === expectedVerdict;
}
function validateSemanticReviewEvidence(payload: Record<string, unknown>, result: Record<string, unknown>, publishedAt: string, scope: PublicationRecoveryScope, expectedTaskIds: Set<string>): boolean {
  const semantic = payload.semanticReview as Record<string, unknown> | null | undefined;
  const gate = payload.deterministicGate as Record<string, unknown> | null | undefined;
  if (!semantic || typeof semantic !== "object" || !gate || typeof gate !== "object" ||
      !hasExactKeys(semantic, ["reviewerId", "reviewerProvider", "reviewerModel", "verdict", "findings", "citationsVerified", "reviewedAt", "closureEligible"]) ||
      payload.workspaceId !== scope.workspaceId || payload.missionId !== scope.missionId ||
      typeof payload.submittingAgentId !== "string" || !payload.submittingAgentId.trim() ||
      payload.submittingAgentId !== scope.submittingAgentId || semantic.reviewerId === scope.submittingAgentId ||
      gate.workspaceId !== scope.workspaceId || gate.missionId !== scope.missionId ||
      gate.submittingAgentId !== scope.submittingAgentId ||
      gate.reviewerAgentId !== "system:independent-evidence-gate" || gate.reviewerAgentId === scope.submittingAgentId || gate.closureEligible !== false ||
      !validateDeterministicGateConsistency(gate, publishedAt, expectedTaskIds)) return false;
  const provider = semantic.reviewerProvider;
  const model = semantic.reviewerModel;
  const reviewedAt = semantic.reviewedAt;
  const gateReviewedAt = gate.reviewedAt;
  if ((provider !== "openai" && provider !== "gemini") || typeof model !== "string" || !model.trim() ||
      semantic.reviewerId !== `system:semantic-review:${provider}:${model}` ||
      !validVerdict(semantic.verdict) || semantic.citationsVerified !== true || semantic.closureEligible !== false ||
      typeof reviewedAt !== "string" || !Number.isFinite(Date.parse(reviewedAt)) || new Date(reviewedAt).toISOString() !== reviewedAt ||
      typeof gateReviewedAt !== "string" || !Number.isFinite(Date.parse(gateReviewedAt)) || Date.parse(gateReviewedAt) > Date.parse(reviewedAt) ||
      !Number.isFinite(Date.parse(publishedAt)) || Date.parse(reviewedAt) > Date.parse(publishedAt) ||
      !Array.isArray(semantic.findings) || !Array.isArray(payload.findings)) return false;
  const sources = buildRecoveryEvidenceSources(result);
  if (!sources) return false;
  const expectedAiFindings: Record<string, unknown>[] = [];
  for (const rawFinding of semantic.findings as Array<Record<string, unknown>>) {
    if (!rawFinding || typeof rawFinding !== "object" || Array.isArray(rawFinding) ||
        !hasExactKeys(rawFinding, ["code", "severity", "message", "citations"]) ||
        typeof rawFinding.code !== "string" || !rawFinding.code.trim() ||
        !["blocking", "major", "minor"].includes(String(rawFinding.severity)) ||
        typeof rawFinding.message !== "string" || !rawFinding.message.trim() ||
        !Array.isArray(rawFinding.citations)) return false;
    const citationKeys = new Set<string>();
    for (const rawCitation of rawFinding.citations as Array<Record<string, unknown>>) {
      if (!rawCitation || typeof rawCitation !== "object" || Array.isArray(rawCitation) ||
          !hasExactKeys(rawCitation, ["sourceId", "quote"]) ||
          typeof rawCitation.sourceId !== "string" || !rawCitation.sourceId.trim() ||
          typeof rawCitation.quote !== "string" || !rawCitation.quote.trim()) return false;
      const citationKey = `${rawCitation.sourceId}\u0000${rawCitation.quote}`;
      if (citationKeys.has(citationKey)) return false;
      citationKeys.add(citationKey);
      const sourceText = sources.get(rawCitation.sourceId);
      if (typeof sourceText !== "string" || !sourceText.includes(rawCitation.quote)) return false;
    }
    expectedAiFindings.push({
      code: `AI_${rawFinding.code}`,
      severity: rawFinding.severity === "blocking" ? "blocking" : rawFinding.severity,
      message: rawFinding.message,
      citations: rawFinding.citations,
    });
  }
  const hasBlockingSemanticFinding = (semantic.findings as Array<Record<string, unknown>>).some(finding => finding.severity === "blocking");
  const hasMajorSemanticFinding = (semantic.findings as Array<Record<string, unknown>>).some(finding => finding.severity === "major");
  if ((hasBlockingSemanticFinding && semantic.verdict !== "rejected") || (hasMajorSemanticFinding && semantic.verdict === "accepted")) return false;
  return sameJson(payload.findings, [...(gate.findings as Array<Record<string, unknown>>), ...expectedAiFindings]);
}
function validateReviewPayload(payload: Record<string, unknown>, result: Record<string, unknown>, publishedAt: string, scope: PublicationRecoveryScope, expectedTaskIds: Set<string>): boolean {
  if (!hasExactKeys(payload, ["workspaceId", "missionId", "submittingAgentId", "verdict", "reviewerAgentId", "findings", "reviewedAt", "closureEligible", "qualityScore", "qualityChecks", "semanticReview", "deterministicGate", "publicationId", "reviewerType", "semanticReviewerType"])) return false;
  const semantic = payload.semanticReview as Record<string, unknown> | null | undefined;
  const gate = payload.deterministicGate as Record<string, unknown> | null | undefined;
  if (!semantic || typeof semantic !== "object" || !gate || typeof gate !== "object") return false;
  const expectedVerdict = combinedReviewVerdict(gate.verdict, semantic.verdict);
  return expectedVerdict !== null && payload.verdict === expectedVerdict &&
    payload.reviewedAt === gate.reviewedAt && payload.qualityScore === gate.qualityScore && sameJson(payload.qualityChecks, gate.qualityChecks) &&
    typeof payload.reviewerAgentId === "string" && payload.reviewerAgentId.trim().length > 0 &&
    payload.reviewerAgentId === semantic.reviewerId &&
    payload.reviewerType === "deterministic_independent_evidence_gate" &&
    payload.semanticReviewerType === "independent_ai_semantic_reviewer" &&
    payload.closureEligible === false && Array.isArray(payload.findings) &&
    Array.isArray(semantic.findings) && Array.isArray(gate.findings) &&
    validateSemanticReviewEvidence(payload, result, publishedAt, scope, expectedTaskIds);
}
function validateCompleteReviewResult(result: Record<string, unknown>, payload: Record<string, unknown>, publicationId: string, publishedAt: string): boolean {
  const review = result.coo_review as Record<string, unknown> | null | undefined;
  const independent = review?.independentReview as Record<string, unknown> | null | undefined;
  const submittedAt = review?.submittedAt;
  const semantic = payload.semanticReview as Record<string, unknown> | null | undefined;
  const semanticReviewedAt = semantic?.reviewedAt;
  if (!review || !hasExactKeys(review, ["status", "closureEligible", "independentReview", "submittedAt", "publicationId"]) ||
      review.status !== "pending" || review.closureEligible !== false || review.publicationId !== publicationId || !independent ||
      !hasExactKeys(independent, ["workspaceId", "missionId", "submittingAgentId", "reviewerAgentId", "verdict", "findings", "reviewedAt", "closureEligible", "qualityScore", "qualityChecks", "deterministicGate", "semanticReview"]) ||
      typeof submittedAt !== "string" || !Number.isFinite(Date.parse(submittedAt)) || new Date(submittedAt).toISOString() !== submittedAt ||
      typeof semanticReviewedAt !== "string" || Date.parse(submittedAt) < Date.parse(semanticReviewedAt) || Date.parse(submittedAt) > Date.parse(publishedAt)) return false;
  return ["verdict", "reviewerAgentId", "findings", "semanticReview", "closureEligible", "deterministicGate", "reviewedAt", "qualityScore", "qualityChecks"].every(key => sameJson(payload[key], independent[key]));
}


const COMPLETE_SUBMISSION_REASON = "Livrables soumis — validation indépendante et décision COO requises avant clôture.";
const DELIVERABLE_EVENT = "mission.deliverables.submitted";
const REVIEW_EVENT = "mission.evidence.reviewed";
const COO_HANDOFF_EVENT = "mission.awaiting_coo_validation";
const INCOMPLETE_EVENT = "coo.tasks.incomplete";

/**
 * Verifies a committed publication snapshot without mutating mission, task,
 * event, or lease state. Any ambiguity fails closed and leaves the normal
 * worker retry/failure path in control.
 */
export function verifyCommittedPublicationSnapshot(
  mission: PublicationRecoveryMission | null | undefined,
  events: PublicationRecoveryEvent[] | null | undefined,
  expectedScope: PublicationRecoveryScope,
  operationalTasks: unknown,
): RecoveredPublication | null {
  if (!expectedScope || typeof expectedScope.missionId !== "string" || !expectedScope.missionId.trim() || typeof expectedScope.workspaceId !== "string" || !expectedScope.workspaceId.trim() || typeof expectedScope.submittingAgentId !== "string" || !expectedScope.submittingAgentId.trim()) return null;
  if (!mission || mission.id !== expectedScope.missionId || mission.workspace_id !== expectedScope.workspaceId ||
      typeof mission.agent_id !== "string" || !mission.agent_id.trim() || mission.agent_id !== expectedScope.submittingAgentId ||
      typeof mission.department_id !== "string" || !mission.department_id.trim() ||
      mission.status !== "paused" || mission.lease_token != null || mission.lease_expires_at != null) return null;
  const result = mission.result;
  if (!result || typeof result !== "object") return null;

  const publicationId = String(result.publication_id ?? "").trim();
  if (!publicationId) return null;
  const review = result.coo_review as Record<string, unknown> | null | undefined;
  const complete = review?.status === "pending" && review.closureEligible === false && result.execution_state === undefined;
  const partial = result.execution_state === "partial" && result.coo_review === undefined;
  if (!complete && !partial) return null;

  if (!Array.isArray(events)) return null;
  const allEvents = events;
  const allowedEventTypes = new Set([DELIVERABLE_EVENT, REVIEW_EVENT, COO_HANDOFF_EVENT, INCOMPLETE_EVENT]);
  if (!allEvents.every(event => event && hasExactKeys(event, ["mission_id", "workspace_id", "event_type", "created_at", "payload"]) &&
      event.mission_id === expectedScope.missionId && event.workspace_id === expectedScope.workspaceId &&
      typeof event.event_type === "string" && allowedEventTypes.has(event.event_type) &&
      validAuditTimestamp(event.created_at) && !!event.payload && typeof event.payload === "object" && !Array.isArray(event.payload))) return null;
  // The worker requests one row above the ceiling; a full sentinel page means the read may be truncated.
  if (allEvents.length > 500) return null;
  const taskSnapshot = validateTaskSnapshot(result, complete, mission);
  if (!taskSnapshot) return null;
  const correlated = (eventType: string) => allEvents.filter(
    event => event.event_type === eventType && event.payload?.publicationId === publicationId,
  );
  const deliverables = correlated(DELIVERABLE_EVENT);
  const reviews = correlated(REVIEW_EVENT);
  if (deliverables.length !== 1 || reviews.length !== 1) return null;
  const publishedAt = deliverables[0].created_at;
  if (!validAuditTimestamp(mission.updated_at) || !sameTimestamp(mission.updated_at, publishedAt)) return null;
  if (!validAuditTimestamp(publishedAt) || !sameTimestamp(reviews[0].created_at, publishedAt)) return null;
  if (!validateOperationalTaskEvidence(mission, taskSnapshot, operationalTasks, publicationId, publishedAt) ||
      !deliverables[0].payload || !reviews[0].payload || !validateDeliverablesPayload(result, deliverables[0].payload) ||
      !validateReviewPayload(reviews[0].payload, result, publishedAt, expectedScope, taskSnapshot.expectedTaskIds)) return null;
  if (complete && !validateCompleteReviewResult(result, reviews[0].payload, publicationId, publishedAt)) return null;

  const handoffs = correlated(COO_HANDOFF_EVENT);
  const incompleteEvents = correlated(INCOMPLETE_EVENT);
  if (complete && (handoffs.length !== 1 || incompleteEvents.length !== 0 || !hasExactKeys(handoffs[0].payload, ["publicationId", "reviewStatus", "closureEligible", "atomic", "deliverableCount", "taskCount"]) ||
      !sameTimestamp(handoffs[0].created_at, publishedAt) || handoffs[0].payload?.reviewStatus !== "pending" || handoffs[0].payload?.closureEligible !== false || handoffs[0].payload?.atomic !== true ||
      Number(handoffs[0].payload?.deliverableCount) !== (Array.isArray(result.deliverables) ? result.deliverables.length : 0) ||
      Number(handoffs[0].payload?.taskCount) !== (Array.isArray(result.task_results) ? result.task_results.length : 0))) return null;
  if (partial) {
    const incomplete = correlated(INCOMPLETE_EVENT);
    const incompletePayload = incomplete[0]?.payload;
    if (!taskSnapshot.incompleteTaskTitles) return null;
    const expectedPartialReason = taskSnapshot.blockedCount > 0
      ? `Blocages à traiter : ${taskSnapshot.incompleteTaskTitles.join(" ; ")}`
      : `Exécution partielle : ${taskSnapshot.incompleteCount} tâche(s) restent à terminer.`;
    if (handoffs.length !== 0 || incomplete.length !== 1 ||
        !hasExactKeys(incompletePayload, ["publicationId", "atomic", "blockedCount", "incompleteTasks", "progressPercent", "reason"]) ||
        incompletePayload?.atomic !== true || !sameTimestamp(incomplete[0].created_at, publishedAt) ||
        Number(incompletePayload.blockedCount) !== taskSnapshot.blockedCount || Number(incompletePayload.progressPercent) !== taskSnapshot.progressPercent ||
        !Array.isArray(incompletePayload.incompleteTasks) || incompletePayload.incompleteTasks.length !== taskSnapshot.incompleteCount ||
        !sameJson(incompletePayload.incompleteTasks, taskSnapshot.incompleteTaskTitles) ||
        !incompletePayload.incompleteTasks.every(task => typeof task === "string" && task.trim().length > 0) ||
        typeof incompletePayload.reason !== "string" || !incompletePayload.reason.trim() ||
        incompletePayload.reason !== expectedPartialReason || incompletePayload.reason !== mission.blocked_reason) return null;
  }

  return { complete, publicationId, blockedCount: taskSnapshot.blockedCount, progressPercent: taskSnapshot.progressPercent };
}
