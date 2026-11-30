import { createHash } from "node:crypto";

export type RetryTransitionIntent = {
  transitionId: string;
  missionId: string;
  workspaceId: string;
  attempt: number;
  maxAttempts: number;
  plannedStatus: "queued" | "failed";
  plannedRunAfter: string | null;
  failureCode: string;
  finalEventType: "mission.retry_scheduled" | "mission.failed" | "mission.deliberation_incomplete";
  retryable: boolean;
};

export type RetryTransitionMissionState = {
  status?: string | null;
  attempt_count?: number | null;
  failure_code?: string | null;
  run_after?: string | null;
};

export function createRetryTransitionId(input: {
  workspaceId: string;
  missionId: string;
  attempt: number;
  leaseToken: string;
  kind: "failure" | "deliberation_incomplete";
}): string {
  const leaseFingerprint = createHash("sha256").update(input.leaseToken).digest("hex");
  return createHash("sha256")
    .update([input.workspaceId, input.missionId, String(input.attempt), leaseFingerprint, input.kind].join("\u0000"))
    .digest("hex")
    .slice(0, 32);
}

export function classifyRetryTransitionState(
  intent: RetryTransitionIntent,
  mission: RetryTransitionMissionState | null | undefined
): "committed" | "not_committed" | "diverged" {
  if (!mission) return "diverged";
  const attemptMatches = Number(mission.attempt_count) === intent.attempt;
  if (mission.status === "running" && attemptMatches) return "not_committed";
  const runAfterMatches = intent.plannedRunAfter === null
    ? mission.run_after == null
    : typeof mission.run_after === "string" &&
      Number.isFinite(Date.parse(mission.run_after)) &&
      Date.parse(mission.run_after) === Date.parse(intent.plannedRunAfter);
  return mission.status === intent.plannedStatus &&
    attemptMatches &&
    mission.failure_code === intent.failureCode &&
    runAfterMatches
    ? "committed"
    : "diverged";
}
