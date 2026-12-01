import { detectRetryAuditScanTruncation } from "./retry-audit-scan-completeness.js";
import { fetchBoundedPages } from "./retry-audit-scan-pagination.js";
import { classifyRetryTransitionState } from "./retry-transition-integrity.js";
import {
  RetryAuditScanQueryBudget,
  RetryAuditScanQueryBudgetExceeded,
  DEFAULT_RETRY_AUDIT_SCAN_QUERY_BUDGET,
  type RetryAuditQuerySource,
  type RetryAuditQueryBudgetSnapshot,
} from "./retry-audit-scan-query-budget.js";

export type RetryAuditPageFetcher = (
  path: string,
  offset: number,
  limit: number,
  source: RetryAuditQuerySource,
) => Promise<any[]>;

export type RetryAuditScanOptions = {
  now?: Date;
  queryBudgetLimit?: number;
  pageSizes?: Partial<{ intents: number; relatedEvents: number; missions: number }>;
  maxRows?: Partial<{ intents: number; relatedEvents: number; missions: number }>;
};

export type RetryAuditScanResult = {
  findings: any[];
  incomplete: boolean;
  sources: RetryAuditQuerySource[];
  failureCode: string | null;
  queryStats: RetryAuditQueryBudgetSnapshot;
  durationMs: number;
};

const DEFAULT_PAGE_SIZES = { intents: 50, relatedEvents: 100, missions: 100 };
const DEFAULT_MAX_ROWS = { intents: 250, relatedEvents: 1000, missions: 500 };
const FINAL_EVENT_TYPES = new Set([
  "mission.retry_scheduled",
  "mission.failed",
  "mission.deliberation_incomplete",
]);

function chunkValues(values: string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateRetryIntentEvidence(
  row: any,
  scanStartedAt: Date,
): boolean {
  if (!isRecord(row) || typeof row.id !== "string" || !row.id.trim()) return false;
  if (typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))) return false;
  if (typeof row.workspace_id !== "string" || !row.workspace_id.trim()) return false;
  if (typeof row.mission_id !== "string" || !row.mission_id.trim()) return false;
  if (!isRecord(row.payload)) return false;

  const payload = row.payload;
  if (typeof payload.transitionId !== "string" || payload.transitionId.length < 8) return false;
  if (typeof payload.attempt !== "number" || !Number.isInteger(payload.attempt) || payload.attempt < 1) return false;
  if (typeof payload.maxAttempts !== "number" || !Number.isInteger(payload.maxAttempts) || payload.maxAttempts < 1) return false;
  if ((payload.attempt as number) > (payload.maxAttempts as number)) return false;
  if (payload.plannedStatus !== "queued" && payload.plannedStatus !== "failed") return false;
  if (typeof payload.plannedRunAfter !== "string" || !Number.isFinite(Date.parse(payload.plannedRunAfter))) return false;
  if (typeof payload.failureCode !== "string" || !payload.failureCode.trim()) return false;
  if (typeof payload.finalEventType !== "string" || !FINAL_EVENT_TYPES.has(payload.finalEventType)) return false;
  if (typeof payload.retryable !== "boolean") return false;

  const runAfter = Date.parse(payload.plannedRunAfter);
  const intentCreatedAt = Date.parse(row.created_at);
  if (intentCreatedAt > scanStartedAt.getTime()) return false;
  if (payload.plannedStatus === "queued") {
    return payload.retryable === true &&
      (payload.finalEventType === "mission.retry_scheduled" || payload.finalEventType === "mission.deliberation_incomplete") &&
      (payload.attempt as number) < (payload.maxAttempts as number) &&
      runAfter > intentCreatedAt;
  }
  return payload.finalEventType === "mission.failed" &&
    runAfter <= intentCreatedAt &&
    (payload.retryable === false || (payload.attempt as number) >= (payload.maxAttempts as number));
}

function validateRelatedRetryEventEvidence(row: any): boolean {
  if (!isRecord(row) || typeof row.id !== "string" || !row.id.trim()) return false;
  if (typeof row.workspace_id !== "string" || !row.workspace_id.trim()) return false;
  if (typeof row.mission_id !== "string" || !row.mission_id.trim()) return false;
  if (typeof row.event_type !== "string" || !FINAL_EVENT_TYPES.has(row.event_type) && row.event_type !== "mission.retry_transition_aborted") return false;
  if (!isRecord(row.payload)) return false;
  const transitionId = row.payload.transitionId;
  return transitionId === undefined || typeof transitionId === "string" && transitionId.length >= 8;
}

function validateMissionStateEvidence(rows: any[]): boolean {
  const signatures = new Map<string, string>();
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== "string" || !row.id.trim()) return false;
    if (typeof row.workspace_id !== "string" || !row.workspace_id.trim()) return false;
    if (typeof row.status !== "string" || !row.status.trim()) return false;
    if (typeof row.attempt_count !== "number" || !Number.isInteger(row.attempt_count) || row.attempt_count < 0) return false;
    if (row.failure_code !== null && typeof row.failure_code !== "string") return false;
    if (row.run_after !== null && (typeof row.run_after !== "string" || !Number.isFinite(Date.parse(row.run_after)))) return false;
    const signature = JSON.stringify([row.status, row.attempt_count, row.failure_code, row.run_after]);
    const key = JSON.stringify([row.workspace_id, row.id]);
    const previous = signatures.get(key);
    if (previous !== undefined && previous !== signature) return false;
    signatures.set(key, signature);
  }
  return true;
}

function validateRetryTransitionEventConsistency(intents: any[], relatedEvents: any[]): boolean {
  const seenEventIds = new Set<string>();
  const byTransition = new Map<string, { finalEvents: any[]; abortedEvents: any[] }>();
  for (const event of relatedEvents) {
    if (seenEventIds.has(event.id)) return false;
    seenEventIds.add(event.id);
    const transitionId = event.payload?.transitionId;
    if (typeof transitionId !== "string" || transitionId.length < 8) continue;
    const key = JSON.stringify([event.workspace_id, event.mission_id, transitionId]);
    const evidence = byTransition.get(key) ?? { finalEvents: [], abortedEvents: [] };
    if (FINAL_EVENT_TYPES.has(event.event_type)) evidence.finalEvents.push(event);
    else if (event.event_type === "mission.retry_transition_aborted") evidence.abortedEvents.push(event);
    byTransition.set(key, evidence);
  }
  for (const intent of intents) {
    const payload = intent.payload;
    const key = JSON.stringify([intent.workspace_id, intent.mission_id, payload.transitionId]);
    const evidence = byTransition.get(key);
    if (!evidence) continue;
    if (evidence.finalEvents.length > 1 || evidence.abortedEvents.length > 1) return false;
    if (evidence.finalEvents.length > 0 && evidence.abortedEvents.length > 0) return false;
    const finalEvent = evidence.finalEvents[0];
    if (finalEvent && finalEvent.event_type !== payload.finalEventType) return false;
  }
  return true;
}

function retryIntentSignature(row: any): string {
  const payload = row.payload;
  return JSON.stringify([
    row.workspace_id,
    row.mission_id,
    payload.transitionId,
    payload.attempt,
    payload.maxAttempts,
    payload.plannedStatus,
    payload.plannedRunAfter,
    payload.failureCode,
    payload.finalEventType,
    payload.retryable,
  ]);
}

export async function scanRetryTransitionAuditGaps(
  fetchPage: RetryAuditPageFetcher,
  options: RetryAuditScanOptions = {},
): Promise<RetryAuditScanResult> {
  const startedAt = Date.now();
  const budget = new RetryAuditScanQueryBudget(
    options.queryBudgetLimit ?? DEFAULT_RETRY_AUDIT_SCAN_QUERY_BUDGET,
  );
  const pageSizes = { ...DEFAULT_PAGE_SIZES, ...(options.pageSizes ?? {}) };
  const maxRows = { ...DEFAULT_MAX_ROWS, ...(options.maxRows ?? {}) };
  const scanStartedAt = options.now ?? new Date();
  if (!Number.isFinite(scanStartedAt.getTime())) throw new Error("Invalid retry audit scan timestamp.");
  const cutoff = new Date(scanStartedAt.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const upperBound = encodeURIComponent(scanStartedAt.toISOString());
  const incomplete = (source: RetryAuditQuerySource, failureCode: string): RetryAuditScanResult => ({
    findings: [],
    incomplete: true,
    sources: [source],
    failureCode,
    queryStats: budget.snapshot(),
    durationMs: Math.max(0, Date.now() - startedAt),
  });
  const fetchSourcePages = (
    path: string,
    source: RetryAuditQuerySource,
    pageSize: number,
    rowLimit: number,
  ) => fetchBoundedPages((offset, limit) => {
    budget.consume(source);
    return fetchPage(path, offset, limit, source);
  }, { pageSize, maxRows: rowLimit });

  const intentsPath =
    "afe_agent_events?event_type=eq.mission.retry_transition_intent&created_at=gte." +
    encodeURIComponent(cutoff) + "&created_at=lte." + upperBound +
    "&order=created_at.desc,id.desc&select=id,workspace_id,mission_id,created_at,payload";
  let intentScan;
  try {
    intentScan = await fetchSourcePages(intentsPath, "intents", pageSizes.intents, maxRows.intents);
  } catch (error) {
    return incomplete("intents", error instanceof RetryAuditScanQueryBudgetExceeded ? "query_budget_exhausted" : "query_failed");
  }
  const intentBound = detectRetryAuditScanTruncation({
    intents: intentScan.rows.length, relatedEvents: 0, missions: 0,
  });
  if (!intentScan.complete || intentBound.incomplete) return incomplete("intents", "row_limit_reached");
  const intents = intentScan.rows;
  if (!intents.length) return {
    findings: [], incomplete: false, sources: [], failureCode: null,
    queryStats: budget.snapshot(), durationMs: Math.max(0, Date.now() - startedAt),
  };

  // Treat malformed or contradictory evidence as an incomplete scan. Do not
  // silently skip it or emit findings from a partially trustworthy input set.
  const signaturesByTransition = new Map<string, string>();
  for (const row of intents) {
    if (!validateRetryIntentEvidence(row, scanStartedAt)) return incomplete("intents", "invalid_evidence");
    const transitionId = row.payload.transitionId as string;
    const signature = retryIntentSignature(row);
    const previous = signaturesByTransition.get(transitionId);
    if (previous !== undefined && previous !== signature) return incomplete("intents", "invalid_evidence");
    signaturesByTransition.set(transitionId, signature);
  }

  const workspaceIds = Array.from(new Set(intents.map(x => x.workspace_id)));
  const inList = (values: string[]) => "in.(" + values.map(encodeURIComponent).join(",") + ")";
  // Keep mission IDs paired with their owning workspace chunk. A global Cartesian
  // product of workspace and mission chunks creates empty cross-scope queries.
  const workspaceMissionGroups = chunkValues(workspaceIds, 50)
    .map(workspaceChunk => {
      const workspaceSet = new Set(workspaceChunk);
      const scopedMissionIds = Array.from(new Set(
        intents.filter(intent => workspaceSet.has(intent.workspace_id)).map(intent => intent.mission_id),
      ));
      return { workspaceChunk, missionChunks: chunkValues(scopedMissionIds, 50) };
    })
    .filter(group => group.missionChunks.length > 0);

  const relatedEvents: any[] = [];
  for (const group of workspaceMissionGroups) {
    for (const missionChunk of group.missionChunks) {
      const workspaceChunk = group.workspaceChunk;
      const remaining = maxRows.relatedEvents - relatedEvents.length;
      if (remaining <= 0) return incomplete("related_events", "row_limit_reached");
      const relatedPath =
        "afe_agent_events?mission_id=" + inList(missionChunk) + "&workspace_id=" + inList(workspaceChunk) +
        "&event_type=in.(mission.retry_scheduled,mission.failed,mission.deliberation_incomplete,mission.retry_transition_aborted)" +
        "&created_at=lte." + upperBound + "&order=created_at.asc,id.asc" +
        "&select=id,workspace_id,mission_id,event_type,payload";
      let page;
      try {
        page = await fetchSourcePages(relatedPath, "related_events", pageSizes.relatedEvents, remaining);
      } catch (error) {
        return incomplete("related_events", error instanceof RetryAuditScanQueryBudgetExceeded ? "query_budget_exhausted" : "query_failed");
      }
      relatedEvents.push(...page.rows);
      const bound = detectRetryAuditScanTruncation({
        intents: intents.length, relatedEvents: relatedEvents.length, missions: 0,
      });
      if (!page.complete || bound.incomplete) return incomplete("related_events", "row_limit_reached");
    }
  }

  if (!relatedEvents.every(validateRelatedRetryEventEvidence)) return incomplete("related_events", "invalid_evidence");
  if (!validateRetryTransitionEventConsistency(intents, relatedEvents)) return incomplete("related_events", "invalid_evidence");

  const missionRows: any[] = [];
  for (const group of workspaceMissionGroups) {
    for (const missionChunk of group.missionChunks) {
      const workspaceChunk = group.workspaceChunk;
      const remaining = maxRows.missions - missionRows.length;
      if (remaining <= 0) return incomplete("missions", "row_limit_reached");
      const missionPath =
        "afe_agent_missions?id=" + inList(missionChunk) + "&workspace_id=" + inList(workspaceChunk) +
        "&order=id.asc&select=id,workspace_id,status,attempt_count,failure_code,run_after";
      let page;
      try {
        page = await fetchSourcePages(missionPath, "missions", pageSizes.missions, remaining);
      } catch (error) {
        return incomplete("missions", error instanceof RetryAuditScanQueryBudgetExceeded ? "query_budget_exhausted" : "query_failed");
      }
      missionRows.push(...page.rows);
      const bound = detectRetryAuditScanTruncation({
        intents: intents.length, relatedEvents: relatedEvents.length, missions: missionRows.length,
      });
      if (!page.complete || bound.incomplete) return incomplete("missions", "row_limit_reached");
    }
  }

  if (!validateMissionStateEvidence(missionRows)) return incomplete("missions", "invalid_evidence");

  const finalTypes = new Set([
    "mission.retry_scheduled", "mission.failed", "mission.deliberation_incomplete",
  ]);
  const findings: any[] = [];
  const seenTransitions = new Set<string>();
  for (const intentEvent of intents) {
    const payload = intentEvent.payload ?? {};
    const transitionId = String(payload.transitionId ?? "");
    if (!transitionId || seenTransitions.has(transitionId)) continue;
    seenTransitions.add(transitionId);
    const matching = relatedEvents.filter(
      event => event.workspace_id === intentEvent.workspace_id &&
        event.mission_id === intentEvent.mission_id &&
        String(event.payload?.transitionId ?? "") === transitionId,
    );
    const finalEvidence = matching.find(event => finalTypes.has(event.event_type));
    const abortedEvidence = matching.find(event => event.event_type === "mission.retry_transition_aborted");
    const mission = missionRows.find(
      row => row.workspace_id === intentEvent.workspace_id && row.id === intentEvent.mission_id,
    );
    const state = classifyRetryTransitionState(payload, mission);
    // Audit evidence is not sufficient by itself: reconcile it with the persisted mission.
    if (finalEvidence) {
      if (state !== "committed") return incomplete("missions", "invalid_evidence");
      continue;
    }
    if (abortedEvidence) {
      if (state !== "not_committed") return incomplete("missions", "invalid_evidence");
      continue;
    }
    if (state === "not_committed") continue;
    findings.push({
      transitionId,
      missionId: intentEvent.mission_id,
      workspaceId: intentEvent.workspace_id,
      attempt: payload.attempt,
      failureCode: payload.failureCode,
      state,
      plannedStatus: payload.plannedStatus,
      observedStatus: mission?.status ?? "missing",
    });
  }
  return {
    findings,
    incomplete: false,
    sources: [],
    failureCode: null,
    queryStats: budget.snapshot(),
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}
