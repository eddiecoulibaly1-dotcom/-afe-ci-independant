import type { LeaseRecoveryAnomalyCode, LeaseRecoveryEventRow, LeaseRecoveryMissionRow } from "./coo-lease-recovery-reconciliation.js";

export type LeaseRecoveryEvidenceFetcher = (path: string) => Promise<unknown>;

export type BoundedLeaseRecoveryEvidence = {
  events: LeaseRecoveryEventRow[];
  missions: LeaseRecoveryMissionRow[];
  eventsLimitReached: boolean;
  missionsLimitReached: boolean;
};

export type BoundedLeaseRecoveryEvidenceOptions = {
  now?: number;
  pageSize?: number;
  maxPages?: number;
};

export class LeaseRecoveryScanError extends Error {
  constructor(source: "events" | "missions" | "linked_missions", offset: number, reason: "fetch_failed" | "invalid_response_shape" | "invalid_row_shape") {
    super("COO recovery evidence scan " + source + " offset " + offset + ": " + reason);
    this.name = "LeaseRecoveryScanError";
  }
}

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  return Number.isInteger(value) ? Math.max(min, Math.min(max, value as number)) : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function validTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function validNullableNumeric(value: unknown): boolean {
  return value === null || typeof value === "number" || typeof value === "string";
}

// IDs are interpolated into PostgREST in.(...) filters. Keep the accepted
// token alphabet narrow so malformed rows cannot alter the query expression.
function isSafeQueryIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64 && /^[A-Za-z0-9_-]+$/.test(value);
}

function isSafeEventIdentifier(value: unknown): boolean {
  return typeof value === "number" ? Number.isSafeInteger(value) && value >= 0 : isSafeQueryIdentifier(value);
}


function isLeaseRecoveryEventRow(value: unknown): value is LeaseRecoveryEventRow {
  if (!isRecord(value)) return false;
  return isSafeEventIdentifier(value.id)
    && isSafeQueryIdentifier(value.workspace_id)
    && isSafeQueryIdentifier(value.mission_id)
    && typeof value.event_type === "string" && value.event_type.length > 0
    && Object.prototype.hasOwnProperty.call(value, "payload")
    && validTimestamp(value.created_at);
}

function isLeaseRecoveryMissionRow(value: unknown): value is LeaseRecoveryMissionRow {
  if (!isRecord(value)) return false;
  return isSafeQueryIdentifier(value.id)
    && isSafeQueryIdentifier(value.workspace_id)
    && typeof value.status === "string" && value.status.length > 0
    && validNullableNumeric(value.attempt_count)
    && validNullableNumeric(value.max_attempts)
    && (value.failure_code === undefined || value.failure_code === null || typeof value.failure_code === "string")
    && (value.run_after === undefined || value.run_after === null || validTimestamp(value.run_after))
    && validTimestamp(value.updated_at);
}

async function readValidatedPage<T>(
  fetchPage: LeaseRecoveryEvidenceFetcher,
  path: string,
  source: "events" | "missions" | "linked_missions",
  offset: number,
  validator: (value: unknown) => value is T,
): Promise<T[]> {
  let response: unknown;
  try {
    response = await fetchPage(path);
  } catch {
    throw new LeaseRecoveryScanError(source, offset, "fetch_failed");
  }
  if (!Array.isArray(response)) throw new LeaseRecoveryScanError(source, offset, "invalid_response_shape");
  if (response.some((row) => !validator(row))) throw new LeaseRecoveryScanError(source, offset, "invalid_row_shape");
  return response as T[];
}

async function readPages<T>(
  fetchPage: LeaseRecoveryEvidenceFetcher,
  basePath: string,
  pageSize: number,
  maxPages: number,
  source: "events" | "missions",
  validator: (value: unknown) => value is T,
): Promise<{ rows: T[]; limitReached: boolean }> {
  const rows: T[] = [];
  let limitReached = false;
  for (let page = 0; page < maxPages; page++) {
    const offset = page * pageSize;
    const path = basePath + "&limit=" + pageSize + "&offset=" + offset;
    const current = await readValidatedPage(fetchPage, path, source, offset, validator);
    rows.push(...current);
    if (current.length < pageSize) break;
    if (page === maxPages - 1) limitReached = true;
  }
  return { rows, limitReached };
}

export type LeaseRecoveryScanSummary = {
  scannedEvents: number;
  scannedMissions: number;
  anomalyCount: number;
  anomalyCounts: Record<string, number>;
  eventsLimitReached: boolean;
  missionsLimitReached: boolean;
  durationMs: number;
};

const KNOWN_RECOVERY_ANOMALY_CODES = new Set<LeaseRecoveryAnomalyCode>([
  "duplicate_recovery_event",
  "invalid_recovery_event_payload",
  "recovery_event_orphaned_mission",
  "recovery_event_workspace_mismatch",
  "recovery_event_state_diverged",
  "missing_recovery_event",
  "reconciliation_scan_limit_reached",
]);

function safeMetricInteger(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value)));
}

export function summarizeLeaseRecoveryScan(input: {
  scannedEvents: number;
  scannedMissions: number;
  anomalies: Array<{ code: string }>;
  eventsLimitReached: boolean;
  missionsLimitReached: boolean;
  durationMs: number;
}): LeaseRecoveryScanSummary {
  const anomalyCounts: Record<string, number> = {};
  const anomalies = Array.isArray(input.anomalies) ? input.anomalies : [];
  for (const anomaly of anomalies) {
    const code = anomaly && typeof anomaly.code === "string" && KNOWN_RECOVERY_ANOMALY_CODES.has(anomaly.code as LeaseRecoveryAnomalyCode)
      ? anomaly.code
      : "unknown";
    anomalyCounts[code] = (anomalyCounts[code] ?? 0) + 1;
  }
  return {
    scannedEvents: safeMetricInteger(input.scannedEvents),
    scannedMissions: safeMetricInteger(input.scannedMissions),
    anomalyCount: safeMetricInteger(anomalies.length),
    anomalyCounts,
    eventsLimitReached: input.eventsLimitReached,
    missionsLimitReached: input.missionsLimitReached,
    durationMs: safeMetricInteger(input.durationMs),
  };
}

export async function fetchBoundedLeaseRecoveryEvidence(
  fetchPage: LeaseRecoveryEvidenceFetcher,
  options: BoundedLeaseRecoveryEvidenceOptions = {},
): Promise<BoundedLeaseRecoveryEvidence> {
  const pageSize = clampInteger(options.pageSize, 100, 1, 100);
  const maxPages = clampInteger(options.maxPages, 2, 1, 3);
  const since = new Date((options.now ?? Date.now()) - 24 * 60 * 60 * 1000).toISOString();
  const encodedSince = encodeURIComponent(since);

  const eventQuery = "afe_agent_events?event_type=in.(mission.lease_expired_retry_scheduled,mission.lease_expired_failed)&created_at=gte." + encodedSince + "&select=id,workspace_id,mission_id,event_type,payload,created_at&order=created_at.desc";
  const missionQuery = "afe_agent_missions?failure_code=eq.WORKER_LEASE_EXPIRED&updated_at=gte." + encodedSince + "&select=id,workspace_id,status,attempt_count,max_attempts,failure_code,run_after,updated_at&order=updated_at.desc";

  const [eventScan, recentMissionScan] = await Promise.all([
    readPages<LeaseRecoveryEventRow>(fetchPage, eventQuery, pageSize, maxPages, "events", isLeaseRecoveryEventRow),
    readPages<LeaseRecoveryMissionRow>(fetchPage, missionQuery, pageSize, maxPages, "missions", isLeaseRecoveryMissionRow),
  ]);

  const missionIds = Array.from(new Set(eventScan.rows.map((event) => String(event.mission_id)).filter(Boolean)));
  const linkedChunks: string[][] = [];
  for (let offset = 0; offset < missionIds.length; offset += pageSize) linkedChunks.push(missionIds.slice(offset, offset + pageSize));
  const linkedMissions = (await Promise.all(linkedChunks.map(async (chunk, index) => {
    const path = "afe_agent_missions?id=in.(" + chunk.join(",") + ")&select=id,workspace_id,status,attempt_count,max_attempts,failure_code,run_after,updated_at&limit=" + pageSize;
    return await readValidatedPage(fetchPage, path, "linked_missions", index, isLeaseRecoveryMissionRow);
  }))).flat();

  const missionMap = new Map<string, LeaseRecoveryMissionRow>();
  for (const mission of [...linkedMissions, ...recentMissionScan.rows]) missionMap.set(mission.id, mission);

  return {
    events: eventScan.rows,
    missions: Array.from(missionMap.values()),
    eventsLimitReached: eventScan.limitReached,
    missionsLimitReached: recentMissionScan.limitReached,
  };
}
