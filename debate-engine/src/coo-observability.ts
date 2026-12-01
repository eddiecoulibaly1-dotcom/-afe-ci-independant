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
const SAFE_EVENT = /^[A-Za-z0-9._-]{1,100}$/;
const SAFE_FIELDS = new Set([
  "method", "resource", "operation", "outcome", "statusCode", "durationMs",
  "errorCode", "workerMode", "workerExecutionAllowed", "runId", "missionId",
  "taskId", "agentId", "retryCount", "attempt", "step", "processed", "claimed",
  "completed", "paused", "blockedCount", "reapedCount"
]);

function safeId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return SAFE_ID.test(trimmed) ? trimmed : undefined;
}

function safeField(value: unknown): string | number | boolean | null | undefined {
  if (typeof value === "boolean" || value === null) return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return value.trim().slice(0, 128);
  return undefined;
}

export function createCooRuntimeContext(input: CooRuntimeContextInput = {}): CooRuntimeContext {
  const supplied = Array.isArray(input.requestId) ? input.requestId[0] : input.requestId;
  return {
    correlationId: safeId(supplied) ?? randomUUID(),
    startedAt: Number.isFinite(input.startedAt) ? Number(input.startedAt) : Date.now(),
    ...(safeId(input.workspaceId) ? { workspaceId: safeId(input.workspaceId) } : {})
  };
}

export function buildCooRuntimeEvent(
  eventName: string,
  context: CooRuntimeContext,
  fields: Record<string, unknown> = {}
): Record<string, unknown> {
  const event = SAFE_EVENT.test(eventName) ? eventName : "invalid_event";
  const record: Record<string, unknown> = {
    service: "afe-ci-coo-runtime",
    timestamp: new Date().toISOString(),
    event,
    correlationId: safeId(context.correlationId) ?? randomUUID()
  };
  if (context.workspaceId && safeId(context.workspaceId)) record.workspaceId = context.workspaceId;
  for (const [key, value] of Object.entries(fields)) {
    if (!SAFE_FIELDS.has(key)) continue;
    const safe = safeField(value);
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
