import type { LeaseRecoveryEventRow, LeaseRecoveryMissionRow } from "./coo-lease-recovery-reconciliation.js";

export type LeaseRecoveryEvidenceFetcher = (path: string) => Promise<unknown[]>;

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

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  return Number.isInteger(value) ? Math.max(min, Math.min(max, value as number)) : fallback;
}

async function readPages<T>(
  fetchPage: LeaseRecoveryEvidenceFetcher,
  basePath: string,
  pageSize: number,
  maxPages: number,
): Promise<{ rows: T[]; limitReached: boolean }> {
  const rows: T[] = [];
  let limitReached = false;
  for (let page = 0; page < maxPages; page++) {
    const path = basePath + "&limit=" + pageSize + "&offset=" + (page * pageSize);
    const current = await fetchPage(path) as T[];
    rows.push(...(current ?? []));
    if ((current ?? []).length < pageSize) break;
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

export function summarizeLeaseRecoveryScan(input: {
  scannedEvents: number;
  scannedMissions: number;
  anomalies: Array<{ code: string }>;
  eventsLimitReached: boolean;
  missionsLimitReached: boolean;
  durationMs: number;
}): LeaseRecoveryScanSummary {
  const anomalyCounts: Record<string, number> = {};
  for (const anomaly of input.anomalies) anomalyCounts[anomaly.code] = (anomalyCounts[anomaly.code] ?? 0) + 1;
  return {
    scannedEvents: Math.max(0, Math.floor(input.scannedEvents)),
    scannedMissions: Math.max(0, Math.floor(input.scannedMissions)),
    anomalyCount: input.anomalies.length,
    anomalyCounts,
    eventsLimitReached: input.eventsLimitReached,
    missionsLimitReached: input.missionsLimitReached,
    durationMs: Math.max(0, Math.floor(input.durationMs)),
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
    readPages<LeaseRecoveryEventRow>(fetchPage, eventQuery, pageSize, maxPages),
    readPages<LeaseRecoveryMissionRow>(fetchPage, missionQuery, pageSize, maxPages),
  ]);

  const missionIds = Array.from(new Set(eventScan.rows.map((event) => String(event.mission_id)).filter(Boolean)));
  const linkedChunks: string[][] = [];
  for (let offset = 0; offset < missionIds.length; offset += pageSize) linkedChunks.push(missionIds.slice(offset, offset + pageSize));
  const linkedMissions = (await Promise.all(linkedChunks.map(async (chunk) => {
    const path = "afe_agent_missions?id=in.(" + chunk.join(",") + ")&select=id,workspace_id,status,attempt_count,max_attempts,failure_code,run_after,updated_at&limit=" + pageSize;
    return await fetchPage(path) as LeaseRecoveryMissionRow[];
  }))).flat().filter(Boolean);

  const missionMap = new Map<string, LeaseRecoveryMissionRow>();
  for (const mission of [...linkedMissions, ...recentMissionScan.rows]) missionMap.set(mission.id, mission);

  return {
    events: eventScan.rows,
    missions: Array.from(missionMap.values()),
    eventsLimitReached: eventScan.limitReached,
    missionsLimitReached: recentMissionScan.limitReached,
  };
}
