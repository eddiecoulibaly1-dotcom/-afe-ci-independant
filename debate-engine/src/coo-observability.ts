import { randomUUID } from "node:crypto";

export type CooRuntimeLevel = "info" | "warn" | "error";
export type CooRuntimeContext = {
  correlationId: string;
  startedAt: number;
  workspaceId?: string;
};
export type CooRuntimeContextInput = {
  requestId?: string | string[];
  workspaceId?: string;
  startedAt?: number;
};
export type CooRuntimeLogSink = Pick<Console, "info" | "warn" | "error">;

const SAFE_ID = /^[A-Za-z0-9._:-]{8,128}$/;
const SAFE_EVENT = new Set([
  "coo.http.request.started",
  "coo.http.request.finished",
  "coo.http.request.failed",
  "coo.worker.execution.blocked",
  "coo.worker.tick.completed",
  "coo.worker.task.result",
  "coo.report.worker.completed",
  "coo.report.worker.failed"
]);
const SAFE_FIELDS = new Set([
  "method", "resource", "operation", "outcome", "statusCode", "durationMs",
  "errorCode", "workerMode", "workerExecutionAllowed", "runId", "missionId",
  "taskId", "agentId", "retryCount", "attempt", "step", "taskCount", "processed", "claimed",
  "completed", "paused", "awaitingCooValidation", "blockedCount", "reapedCount"
]);
const SAFE_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const SAFE_RESOURCES = new Set([
  "reconciliation", "archives", "execute-next", "dashboard", "supervision",
  "orchestrate", "orchestrations", "departments", "missions", "tasks", "alerts",
  "reports", "settings", "report-worker"
]);
const SAFE_OPERATIONS = new Set(["execute-next", "report-worker"]);
const SAFE_OUTCOMES = new Set(["blocked", "error", "rejected", "success", "completed", "awaiting_validation", "paused", "claimed", "idle"]);
const SAFE_ERROR_CODES = new Set([
  "PREVIEW_DB_ISOLATION_REQUIRED", "PREVIEW_DATABASE_ISOLATION_REQUIRED",
  "REPORT_WORKER_FAILED", "COO_REQUEST_FAILED",
  "RATE_LIMITED", "REQUEST_TIMEOUT", "REMOTE_SERVER_ERROR", "TIMEOUT", "NETWORK_TRANSIENT",
  "REMOTE_CLIENT_ERROR", "WORKER_VALIDATION_OR_CONFIGURATION", "UNCLASSIFIED_TRANSIENT",
  "DELIBERATION_INCOMPLETE"
]);
export function safeCooFailureCode(code: unknown): string {
  return typeof code === "string" && SAFE_ERROR_CODES.has(code) ? code : "COO_REQUEST_FAILED";
}

export function safeCooFailureMessage(code: unknown): string {
  return `Worker execution failed (${safeCooFailureCode(code)}).`;
}
const SAFE_WORKER_MODES = new Set(["cron", "manual_preview", "manual"]);
const ID_FIELDS = new Set(["runId", "missionId", "taskId", "agentId"]);
const BOOLEAN_FIELDS = new Set(["workerExecutionAllowed", "claimed", "completed", "paused", "awaitingCooValidation"]);
const NUMBER_FIELDS = new Set([
  "statusCode", "durationMs", "retryCount", "attempt", "step", "taskCount", "processed",
  "blockedCount", "reapedCount"
]);

function safeId(value: unknown): string | undefined {
  if (typeof value !== "string" || value !== value.trim()) return undefined;
  return SAFE_ID.test(value) ? value : undefined;
}

function safeField(key: string, value: unknown): string | number | boolean | null | undefined {
  if (ID_FIELDS.has(key)) return value === null ? null : safeId(value);
  if (BOOLEAN_FIELDS.has(key)) return typeof value === "boolean" ? value : undefined;
  if (NUMBER_FIELDS.has(key)) {
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) return undefined;
    if (key === "statusCode") return value >= 100 && value <= 599 ? value : undefined;
    if (key === "durationMs") return value >= 0 && value <= 86_400_000 ? value : undefined;
    return value >= 0 && value <= 10_000_000 ? value : undefined;
  }
  if (typeof value !== "string") return undefined;
  switch (key) {
    case "method": return SAFE_METHODS.has(value) ? value : undefined;
    case "resource": return SAFE_RESOURCES.has(value) ? value : undefined;
    case "operation": return SAFE_OPERATIONS.has(value) ? value : undefined;
    case "outcome": return SAFE_OUTCOMES.has(value) ? value : undefined;
    case "errorCode": return SAFE_ERROR_CODES.has(value) ? value : undefined;
    case "workerMode": return SAFE_WORKER_MODES.has(value) ? value : undefined;
    default: return undefined;
  }
}

export function createCooRuntimeContext(input: CooRuntimeContextInput = {}): CooRuntimeContext {
  const supplied = Array.isArray(input.requestId) ? input.requestId[0] : input.requestId;
  const workspaceId = safeId(input.workspaceId);
  const requestedStart = input.startedAt;
  const now = Date.now();
  const startedAt = typeof requestedStart === "number"
    && Number.isSafeInteger(requestedStart)
    && requestedStart >= 0
    && requestedStart <= now
    ? requestedStart
    : now;
  return {
    correlationId: safeId(supplied) ?? randomUUID(),
    startedAt,
    ...(workspaceId ? { workspaceId } : {})
  };
}

export function buildCooRuntimeEvent(
  eventName: string,
  context: CooRuntimeContext,
  fields: Record<string, unknown> = {}
): Record<string, unknown> {
  const event = SAFE_EVENT.has(eventName) ? eventName : "invalid_event";
  const record: Record<string, unknown> = {
    service: "afe-ci-coo-runtime",
    timestamp: new Date().toISOString(),
    event,
    correlationId: safeId(context.correlationId) ?? randomUUID()
  };
  if (context.workspaceId && safeId(context.workspaceId)) record.workspaceId = context.workspaceId;
  for (const [key, value] of Object.entries(fields)) {
    if (!SAFE_FIELDS.has(key)) continue;
    const safe = safeField(key, value);
    if (safe !== undefined) record[key] = safe;
  }
  return record;
}

export function logCooRuntimeEvent(
  eventName: string,
  context: CooRuntimeContext,
  fields: Record<string, unknown> = {},
  level: CooRuntimeLevel = "info",
  sink: CooRuntimeLogSink = console
): Record<string, unknown> {
  const record = buildCooRuntimeEvent(eventName, context, fields);
  const line = JSON.stringify(record);
  sink[level](line);
  return record;
}
