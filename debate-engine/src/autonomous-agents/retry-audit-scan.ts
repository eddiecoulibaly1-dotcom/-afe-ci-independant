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

function chunkValues(values: string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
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
    "&order=created_at.desc,id.desc&select=id,workspace_id,mission_id,payload";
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

  const missionIds = Array.from(new Set(intents.map(x => String(x.mission_id)).filter(Boolean)));
  const workspaceIds = Array.from(new Set(intents.map(x => String(x.workspace_id)).filter(Boolean)));
  if (!missionIds.length || !workspaceIds.length) return incomplete("intents", "invalid_scope");
  const inList = (values: string[]) => "in.(" + values.map(encodeURIComponent).join(",") + ")";
  const missionChunks = chunkValues(missionIds, 50);
  const workspaceChunks = chunkValues(workspaceIds, 50);

  const relatedEvents: any[] = [];
  for (const workspaceChunk of workspaceChunks) {
    for (const missionChunk of missionChunks) {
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

  const missionRows: any[] = [];
  for (const workspaceChunk of workspaceChunks) {
    for (const missionChunk of missionChunks) {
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
    if (matching.some(event => finalTypes.has(event.event_type) || event.event_type === "mission.retry_transition_aborted")) continue;
    const mission = missionRows.find(
      row => row.workspace_id === intentEvent.workspace_id && row.id === intentEvent.mission_id,
    );
    const state = classifyRetryTransitionState(payload, mission);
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
