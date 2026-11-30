export type CooWorkerTick = {
  worker_key?: string;
  environment?: string;
  status?: string;
  heartbeat_at?: string | null;
};

export type CooWorkerHeartbeatFinding = {
  workerKey: string;
  environment: "preview" | "development";
  severity: "warning" | "critical";
  staleMinutes: number;
  thresholdMinutes: number;
  heartbeatAt: string;
  title: string;
  description: string;
};

/** Detects only a stuck active tick; missing/idle ticks are not failures in Preview. */
export function detectStaleCooWorkerHeartbeat(
  ticks: readonly CooWorkerTick[],
  now = Date.now(),
  options: { environment?: string; workerKey?: string; staleMinutes?: number; criticalMinutes?: number } = {}
): CooWorkerHeartbeatFinding | null {
  if (!Number.isFinite(now)) throw new Error("Invalid worker-heartbeat evaluation timestamp.");
  const environment = options.environment ?? "preview";
  if (environment !== "preview" && environment !== "development") return null;
  const workerKey = options.workerKey ?? "agent-worker-cron";
  const staleThreshold = Number.isFinite(options.staleMinutes) && Number(options.staleMinutes) > 0 ? Number(options.staleMinutes) : 3;
  const criticalThreshold = Number.isFinite(options.criticalMinutes) && Number(options.criticalMinutes) > staleThreshold ? Number(options.criticalMinutes) : 10;
  const latest = ticks
    .filter(t => t.worker_key === workerKey && t.environment === environment)
    .sort((a, b) => Date.parse(b.heartbeat_at ?? "") - Date.parse(a.heartbeat_at ?? ""))[0];
  if (!latest || latest.status !== "running" || !latest.heartbeat_at) return null;
  const heartbeat = Date.parse(latest.heartbeat_at);
  if (!Number.isFinite(heartbeat)) return null;
  const stale = Math.max(0, Math.floor((now - heartbeat) / 60_000));
  if (stale < staleThreshold) return null;
  const severity = stale >= criticalThreshold ? "critical" : "warning";
  return {
    workerKey, environment, severity, staleMinutes: stale, thresholdMinutes: staleThreshold, heartbeatAt: latest.heartbeat_at,
    title: "Worker COO bloqué : heartbeat stale",
    description: "Le tick actif " + workerKey + " en Preview n'a pas renouvelé son heartbeat depuis " + stale + " minute(s) (dernier heartbeat " + latest.heartbeat_at + "). Vérifier le worker et sa lease; ne pas lancer un second worker manuellement sans contrôle d'idempotence."
  };
}
