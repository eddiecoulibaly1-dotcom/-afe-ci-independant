export type LeaseRecoveryMissionRow = {
  id: string;
  workspace_id: string;
  status: string;
  attempt_count: number | string | null;
  max_attempts: number | string | null;
  failure_code?: string | null;
  run_after?: string | null;
  updated_at: string;
};

export type LeaseRecoveryEventRow = {
  id: string | number;
  workspace_id: string;
  mission_id: string;
  event_type: string;
  payload: unknown;
  created_at: string;
};

export type LeaseRecoveryAnomalyCode =
  | "duplicate_recovery_event"
  | "invalid_recovery_event_payload"
  | "recovery_event_orphaned_mission"
  | "recovery_event_workspace_mismatch"
  | "recovery_event_state_diverged"
  | "missing_recovery_event"
  | "reconciliation_scan_limit_reached";

export type LeaseRecoveryAnomaly = {
  code: LeaseRecoveryAnomalyCode;
  severity: "warning" | "critical";
  workspaceId?: string;
  missionId?: string;
  eventId?: string;
  details: string;
};

export type LeaseRecoveryReconciliationOptions = {
  now?: number;
  stateMatchWindowMs?: number;
  missingEventWindowMs?: number;
  eventsLimitReached?: boolean;
  missionsLimitReached?: boolean;
};

const RECOVERY_RETRY_EVENT = "mission.lease_expired_retry_scheduled";
const RECOVERY_FAILED_EVENT = "mission.lease_expired_failed";

function parsedPayload(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
  return null;
}

function timestamp(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function numeric(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && Number.isFinite(parsed) ? parsed : null;
}

function recoveryKey(event: LeaseRecoveryEventRow, payload: Record<string, unknown>): string {
  const runAfter = timestamp(payload.runAfter);
  return [
    event.workspace_id,
    event.mission_id,
    event.event_type,
    numeric(payload.attempt) ?? "invalid",
    String(payload.recoveredStatus ?? "invalid"),
    runAfter ?? "invalid",
  ].join("\u0000");
}

export function reconcileLeaseRecoveryEvidence(
  missions: LeaseRecoveryMissionRow[],
  events: LeaseRecoveryEventRow[],
  options: LeaseRecoveryReconciliationOptions = {},
): LeaseRecoveryAnomaly[] {
  const now = options.now ?? Date.now();
  const stateMatchWindowMs = options.stateMatchWindowMs ?? 120_000;
  const missingEventWindowMs = options.missingEventWindowMs ?? 300_000;
  const anomalies: LeaseRecoveryAnomaly[] = [];
  const missionsById = new Map(missions.map((mission) => [mission.id, mission]));
  const eventsByMission = new Map<string, LeaseRecoveryEventRow[]>();
  const duplicateGroups = new Map<string, LeaseRecoveryEventRow[]>();

  for (const event of events) {
    const missionKey = event.workspace_id + "\u0000" + event.mission_id;
    const missionEvents = eventsByMission.get(missionKey) ?? [];
    missionEvents.push(event);
    eventsByMission.set(missionKey, missionEvents);

    const payload = parsedPayload(event.payload);
    if (!payload) {
      anomalies.push({ code: "invalid_recovery_event_payload", severity: "critical", workspaceId: event.workspace_id, missionId: event.mission_id, eventId: String(event.id), details: "Recovery audit payload is not a JSON object." });
      continue;
    }
    const attempt = numeric(payload.attempt);
    const maxAttempts = numeric(payload.maxAttempts);
    const recoveredStatus = payload.recoveredStatus;
    const runAfter = timestamp(payload.runAfter);
    const expectedEvent = recoveredStatus === "queued" ? RECOVERY_RETRY_EVENT : recoveredStatus === "failed" ? RECOVERY_FAILED_EVENT : null;
    if (!expectedEvent || event.event_type !== expectedEvent || attempt === null || maxAttempts === null || attempt < 1 || maxAttempts < attempt || runAfter === null) {
      anomalies.push({ code: "invalid_recovery_event_payload", severity: "critical", workspaceId: event.workspace_id, missionId: event.mission_id, eventId: String(event.id), details: "Recovery event type/status, attempt ceiling, or runAfter payload is invalid." });
    }

    const duplicateGroup = duplicateGroups.get(recoveryKey(event, payload)) ?? [];
    duplicateGroup.push(event);
    duplicateGroups.set(recoveryKey(event, payload), duplicateGroup);

    const mission = missionsById.get(event.mission_id);
    if (!mission) {
      anomalies.push({ code: "recovery_event_orphaned_mission", severity: "warning", workspaceId: event.workspace_id, missionId: event.mission_id, eventId: String(event.id), details: "Recovery event has no matching mission in the bounded reconciliation fetch." });
      continue;
    }
    if (mission.workspace_id !== event.workspace_id) {
      anomalies.push({ code: "recovery_event_workspace_mismatch", severity: "critical", workspaceId: event.workspace_id, missionId: event.mission_id, eventId: String(event.id), details: "Recovery event workspace does not match the mission workspace." });
      continue;
    }

    const missionUpdatedAt = timestamp(mission.updated_at);
    const eventCreatedAt = timestamp(event.created_at);
    const isSameTransitionWindow = missionUpdatedAt !== null && eventCreatedAt !== null && Math.abs(missionUpdatedAt - eventCreatedAt) <= stateMatchWindowMs;
    if (isSameTransitionWindow && expectedEvent && attempt !== null && maxAttempts !== null && runAfter !== null) {
      const missionRunAfter = timestamp(mission.run_after);
      const stateMatches = mission.status === recoveredStatus
        && numeric(mission.attempt_count) === attempt
        && numeric(mission.max_attempts) === maxAttempts
        && mission.failure_code === "WORKER_LEASE_EXPIRED"
        && missionRunAfter === runAfter;
      if (!stateMatches) {
        anomalies.push({ code: "recovery_event_state_diverged", severity: "critical", workspaceId: event.workspace_id, missionId: event.mission_id, eventId: String(event.id), details: "Mission state, attempt ceiling, failure code, or schedule disagrees with recovery audit evidence near the transition time." });
      }
    }
  }

  for (const [key, grouped] of duplicateGroups) {
    if (grouped.length < 2) continue;
    const [workspaceId, missionId] = key.split("\u0000");
    anomalies.push({ code: "duplicate_recovery_event", severity: "warning", workspaceId, missionId, eventId: String(grouped[0].id), details: "Found " + grouped.length + " duplicate recovery events for the same mission transition evidence." });
  }

  for (const mission of missions) {
    if (mission.failure_code !== "WORKER_LEASE_EXPIRED" || !["queued", "failed"].includes(mission.status)) continue;
    const updatedAt = timestamp(mission.updated_at);
    if (updatedAt === null || now - updatedAt < 0 || now - updatedAt > missingEventWindowMs) continue;
    if (eventsByMission.has(mission.workspace_id + "\u0000" + mission.id)) continue;
    anomalies.push({ code: "missing_recovery_event", severity: "critical", workspaceId: mission.workspace_id, missionId: mission.id, details: "Recently recovered mission has no matching lease-expiration audit event in the scan window." });
  }

  if (options.eventsLimitReached || options.missionsLimitReached) {
    const reached = [options.eventsLimitReached ? "events" : null, options.missionsLimitReached ? "missions" : null].filter(Boolean).join(" and ");
    anomalies.push({ code: "reconciliation_scan_limit_reached", severity: "warning", details: "Bounded read-only scan reached the " + reached + " limit; findings may be incomplete." });
  }

  return anomalies;
}
