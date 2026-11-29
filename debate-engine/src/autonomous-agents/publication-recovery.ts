export type PublicationRecoveryScope = { missionId: string; workspaceId: string };

export type PublicationRecoveryMission = {
  id?: unknown;
  workspace_id?: unknown;
  status?: unknown;
  lease_token?: unknown;
  lease_expires_at?: unknown;
  progress_percent?: unknown;
  blocked_reason?: unknown;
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
function validateTaskSnapshot(result: Record<string, unknown>, complete: boolean, mission: PublicationRecoveryMission): {
  blockedCount: number; incompleteCount: number; progressPercent: number;
} | null {
  if (!Array.isArray(result.task_results)) return null;
  const tasks = result.task_results as Array<Record<string, unknown>>;
  let blockedCount = 0, incompleteCount = 0, sumProgress = 0;
  for (const task of tasks) {
    if (!task || !["done", "in_progress", "blocked"].includes(String(task.status))) return null;
    const progress = Math.max(0, Math.min(100, Math.trunc(Number(task.progressPercent) || 0)));
    sumProgress += progress;
    if (task.status === "done" && progress !== 100) return null;
    if (task.status !== "done") {
      incompleteCount++;
      if (task.status === "blocked") blockedCount++;
    }
  }
  const progressPercent = tasks.length ? Math.round(sumProgress / tasks.length) : 100;
  if (complete) {
    if (incompleteCount !== 0 || blockedCount !== 0 || progressPercent !== 100 || Number(mission.progress_percent) !== 100 ||
        (result.blocked_task_count !== undefined && Number(result.blocked_task_count) !== 0) ||
        (result.mission_progress_percent !== undefined && Number(result.mission_progress_percent) !== 100) ||
        (mission.blocked_reason != null && String(mission.blocked_reason).trim() !== "")) return null;
  } else {
    if (incompleteCount === 0 || Number(result.blocked_task_count) !== blockedCount ||
        Number(result.mission_progress_percent) !== progressPercent || Number(mission.progress_percent) !== progressPercent) return null;
  }
  return { blockedCount, incompleteCount, progressPercent };
}
function validateDeliverablesPayload(result: Record<string, unknown>, payload: Record<string, unknown>): boolean {
  const taskResults = Array.isArray(result.task_results) ? result.task_results as Array<Record<string, unknown>> : null;
  if (!taskResults || typeof result.summary !== "string" || typeof result.analysis !== "string" || !Array.isArray(result.deliverables)) return false;
  const expectedTaskDeliverables = taskResults.map(task => ({
    taskId: task.taskId, status: task.status, deliverable: task.deliverable, summary: task.summary,
  }));
  return payload.summary === result.summary && payload.analysis === result.analysis &&
    sameJson(payload.deliverables, result.deliverables) &&
    sameJson(payload.risks, Array.isArray(result.risks) ? result.risks : []) &&
    sameJson(payload.assumptions, Array.isArray(result.assumptions) ? result.assumptions : []) &&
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
function validateReviewPayload(payload: Record<string, unknown>): boolean {
  const semantic = payload.semanticReview as Record<string, unknown> | null | undefined;
  const gate = payload.deterministicGate as Record<string, unknown> | null | undefined;
  if (!semantic || typeof semantic !== "object" || !gate || typeof gate !== "object") return false;
  const expectedVerdict = combinedReviewVerdict(gate.verdict, semantic.verdict);
  return expectedVerdict !== null && payload.verdict === expectedVerdict &&
    typeof payload.reviewerAgentId === "string" && payload.reviewerAgentId.trim().length > 0 &&
    payload.reviewerAgentId === semantic.reviewerId &&
    payload.reviewerType === "deterministic_independent_evidence_gate" &&
    payload.semanticReviewerType === "independent_ai_semantic_reviewer" &&
    payload.closureEligible === false && Array.isArray(payload.findings) &&
    Array.isArray(semantic.findings) && Array.isArray(gate.findings);
}
function validateCompleteReviewResult(result: Record<string, unknown>, payload: Record<string, unknown>, publicationId: string): boolean {
  const review = result.coo_review as Record<string, unknown> | null | undefined;
  const independent = review?.independentReview as Record<string, unknown> | null | undefined;
  if (!review || review.status !== "pending" || review.closureEligible !== false || review.publicationId !== publicationId || !independent) return false;
  return ["verdict", "reviewerAgentId", "findings", "semanticReview", "closureEligible", "deterministicGate"].every(key => sameJson(payload[key], independent[key]));
}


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
): RecoveredPublication | null {
  if (!expectedScope || typeof expectedScope.missionId !== "string" || !expectedScope.missionId.trim() || typeof expectedScope.workspaceId !== "string" || !expectedScope.workspaceId.trim()) return null;
  if (!mission || mission.id !== expectedScope.missionId || mission.workspace_id !== expectedScope.workspaceId || mission.status !== "paused" || mission.lease_token != null || mission.lease_expires_at != null) return null;
  const result = mission.result;
  if (!result || typeof result !== "object") return null;

  const publicationId = String(result.publication_id ?? "").trim();
  if (!publicationId) return null;
  const review = result.coo_review as Record<string, unknown> | null | undefined;
  const complete = review?.status === "pending" && review.closureEligible === false && result.execution_state !== "partial";
  const partial = result.execution_state === "partial";
  if (!complete && !partial) return null;

  if (!Array.isArray(events)) return null;
  const allEvents = events;
  if (allEvents.some(event => !event || event.mission_id !== expectedScope.missionId || event.workspace_id !== expectedScope.workspaceId)) return null;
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
  if (!deliverables[0].payload || !reviews[0].payload || !validateDeliverablesPayload(result, deliverables[0].payload) || !validateReviewPayload(reviews[0].payload)) return null;
  if (complete && !validateCompleteReviewResult(result, reviews[0].payload, publicationId)) return null;
  const publishedAt = deliverables[0].created_at;
  if (typeof publishedAt !== "string" || !publishedAt || reviews[0].created_at !== publishedAt) return null;

  const handoffs = correlated(COO_HANDOFF_EVENT);
  if (complete && (handoffs.length !== 1 || handoffs[0].created_at !== publishedAt || handoffs[0].payload?.reviewStatus !== "pending" || handoffs[0].payload?.closureEligible !== false || handoffs[0].payload?.atomic !== true || Number(handoffs[0].payload?.deliverableCount) !== (Array.isArray(result.deliverables) ? result.deliverables.length : 0) || Number(handoffs[0].payload?.taskCount) !== (Array.isArray(result.task_results) ? result.task_results.length : 0))) return null;
  if (partial) {
    const incomplete = correlated(INCOMPLETE_EVENT);
    const incompletePayload = incomplete[0]?.payload;
    if (handoffs.length !== 0 || incomplete.length !== 1 || incompletePayload?.atomic !== true || incomplete[0].created_at !== publishedAt ||
        Number(incompletePayload.blockedCount) !== taskSnapshot.blockedCount || Number(incompletePayload.progressPercent) !== taskSnapshot.progressPercent ||
        !Array.isArray(incompletePayload.incompleteTasks) || incompletePayload.incompleteTasks.length !== taskSnapshot.incompleteCount ||
        typeof incompletePayload.reason !== "string" || !incompletePayload.reason.trim() || incompletePayload.reason !== mission.blocked_reason) return null;
  }

  return { complete, publicationId, blockedCount: taskSnapshot.blockedCount, progressPercent: taskSnapshot.progressPercent };
}
