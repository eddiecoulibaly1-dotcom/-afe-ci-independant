export type CooRetryMission = {
  id: string;
  title?: string;
  status: string;
  attempt_count?: number | null;
  max_attempts?: number | null;
  failure_code?: string | null;
  run_after?: string | null;
};

export type CooRetrySchedule = {
  missionId: string;
  attempt: number;
  maxAttempts: number;
  failureCode: string;
  scheduledAt: string;
  minutesUntil: number;
  title: string;
  description: string;
};

/** Pure read-only classification of retries already scheduled by the worker. */
export function detectScheduledCooRetries(missions: readonly CooRetryMission[], now = Date.now()): CooRetrySchedule[] {
  if (!Number.isFinite(now)) throw new Error("Invalid retry-alert evaluation timestamp.");
  const result: CooRetrySchedule[] = [];
  for (const mission of missions) {
    if (!mission?.id || mission.status !== "queued") continue;
    const attempt = Number(mission.attempt_count ?? 0);
    const maxAttempts = Number(mission.max_attempts ?? 3);
    const failureCode = typeof mission.failure_code === "string" ? mission.failure_code.trim() : "";
    const runAfter = typeof mission.run_after === "string" ? Date.parse(mission.run_after) : NaN;
    if (!Number.isFinite(attempt) || attempt < 1 || !Number.isFinite(maxAttempts) || maxAttempts < 1 || attempt >= maxAttempts || !failureCode || !Number.isFinite(runAfter) || runAfter <= now) continue;
    const scheduledAt = new Date(runAfter).toISOString();
    const minutesUntil = Math.max(1, Math.ceil((runAfter - now) / 60_000));
    result.push({
      missionId: mission.id, attempt, maxAttempts, failureCode, scheduledAt, minutesUntil,
      title: "Reprise programmée : " + (mission.title ?? mission.id),
      description: "Tentative " + attempt + "/" + maxAttempts + " programmée dans " + minutesUntil + " minute(s) (" + scheduledAt + "). Code : " + failureCode + ". Surveiller le worker; ne pas redispatcher manuellement."
    });
  }
  result.sort((a, b) => a.missionId.localeCompare(b.missionId));
  return result;
}
