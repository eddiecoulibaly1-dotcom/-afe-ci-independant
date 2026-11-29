export type PublicationRecoveryScope = { missionId: string; workspaceId: string };

export type PublicationRecoveryMission = {
  id?: unknown;
  workspace_id?: unknown;
  status?: unknown;
  lease_token?: unknown;
  lease_expires_at?: unknown;
  progress_percent?: unknown;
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
  const correlated = (eventType: string) => allEvents.filter(
    event => event.event_type === eventType && event.payload?.publicationId === publicationId,
  );
  const deliverables = correlated(DELIVERABLE_EVENT);
  const reviews = correlated(REVIEW_EVENT);
  if (deliverables.length !== 1 || reviews.length !== 1) return null;
  const publishedAt = deliverables[0].created_at;
  if (typeof publishedAt !== "string" || !publishedAt || reviews[0].created_at !== publishedAt) return null;

  const handoffs = correlated(COO_HANDOFF_EVENT);
  if (complete && (handoffs.length !== 1 || handoffs[0].created_at !== publishedAt)) return null;
  if (partial) {
    const incomplete = correlated(INCOMPLETE_EVENT);
    if (handoffs.length !== 0 || incomplete.length !== 1 ||
        incomplete[0].payload?.atomic !== true || incomplete[0].created_at !== publishedAt) return null;
  }

  const blockedRaw = Number(result.blocked_task_count);
  const progressRaw = Number(mission.progress_percent);
  return {
    complete,
    publicationId,
    blockedCount: Number.isFinite(blockedRaw) ? Math.max(0, Math.trunc(blockedRaw)) : 0,
    progressPercent: Number.isFinite(progressRaw) ? Math.max(0, Math.min(100, Math.trunc(progressRaw))) : 0,
  };
}
