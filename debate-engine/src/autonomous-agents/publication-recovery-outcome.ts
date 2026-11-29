export type PublicationRecoveryResult = {
  complete: boolean;
  publicationId: string;
  blockedCount: number;
  progressPercent: number;
};

export type RecoveredWorkerOutcome = {
  tickStatus: "awaiting_validation" | "paused";
  response: {
    claimed: true;
    completed: false;
    missionId: string;
    awaitingCooValidation: boolean;
    paused: boolean;
    publicationRecovered: true;
    publicationId: string;
    blockedTasks: number;
    progressPercent: number;
    retryScheduled: false;
    workerFailureSuppressed: true;
    recoveryOutcome: "awaiting_validation" | "paused";
    dispatchedMessages?: number;
    postCommitError?: string;
  };
};

/**
 * Maps verified post-commit evidence to the same stable worker contract for
 * cron and workspace invocations. Recovery never marks the mission completed
 * and must never schedule a retry after a verified publication.
 */
export function classifyPublicationRecoveryOutcome(
  recovered: PublicationRecoveryResult | null | undefined,
  missionId: string,
  error?: unknown,
  dispatchedMessages?: number,
): RecoveredWorkerOutcome | null {
  if (!recovered || typeof recovered.complete !== "boolean" || typeof missionId !== "string" || !missionId.trim() || typeof recovered.publicationId !== "string" || !recovered.publicationId.trim()) return null;
  if (!Number.isInteger(recovered.blockedCount) || recovered.blockedCount < 0) return null;
  if (!Number.isInteger(recovered.progressPercent) || recovered.progressPercent < 0 || recovered.progressPercent > 100) return null;
  if (recovered.complete && (recovered.blockedCount !== 0 || recovered.progressPercent !== 100)) return null;

  const tickStatus = recovered.complete ? "awaiting_validation" : "paused";
  const response: RecoveredWorkerOutcome["response"] = {
    claimed: true,
    completed: false,
    missionId,
    awaitingCooValidation: recovered.complete,
    paused: !recovered.complete,
    publicationRecovered: true,
    publicationId: recovered.publicationId,
    blockedTasks: recovered.blockedCount,
    progressPercent: recovered.progressPercent,
    retryScheduled: false,
    workerFailureSuppressed: true,
    recoveryOutcome: tickStatus,
  };
  if (Number.isInteger(dispatchedMessages) && (dispatchedMessages as number) >= 0) {
    response.dispatchedMessages = dispatchedMessages;
  }
  if (error != null) {
    const message = (error instanceof Error ? error.message : String(error)).trim().slice(0, 2000);
    if (message) response.postCommitError = message;
  }
  return { tickStatus, response };
}
