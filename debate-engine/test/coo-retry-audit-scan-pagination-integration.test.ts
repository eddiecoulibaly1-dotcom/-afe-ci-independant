import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("E14.17: worker uses PostgREST Range pagination for the retry audit scan", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  assert.match(worker, /import \{ fetchBoundedPages \}/);
  assert.match(worker, /"Range":offset\+"-"\+end/);
  assert.match(worker, /"Range-Unit":"items"/);
  assert.match(worker, /pageSize:RETRY_AUDIT_SCAN_PAGE_SIZES\.intents/);
  assert.match(worker, /pageSize:RETRY_AUDIT_SCAN_PAGE_SIZES\.relatedEvents/);
  assert.match(worker, /pageSize:RETRY_AUDIT_SCAN_PAGE_SIZES\.missions/);
  assert.match(worker, /maxRows:RETRY_AUDIT_SCAN_MAX_ROWS\.intents/);
  assert.match(worker, /maxRows:remaining/);
  assert.match(worker, /created_at=lte/);
  assert.match(worker, /scanUpperBound/);
});

test("E14.17: paginated scan suppresses findings on incomplete source and is worker-gated", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const start = worker.indexOf("async function inspectRetryTransitionAuditGaps");
  const end = worker.indexOf("async function inspectLeaseRecoveryState", start);
  const scan = worker.slice(start, end);
  assert.ok(scan.includes("const incomplete=(source:RetryAuditQuerySource,reason:string)=>({findings:[],incomplete:true,sources:[source]"));
  assert.ok(scan.includes('return incomplete("intents","row_limit_reached")'));
  assert.ok(scan.includes('return incomplete("related_events","row_limit_reached")'));
  assert.ok(scan.includes('return incomplete("missions","row_limit_reached")'));
  assert.match(scan, /workspace_id===intentEvent\.workspace_id&&e\.mission_id===intentEvent\.mission_id/);
  assert.doesNotMatch(scan, /method:"POST"|method:"PATCH"/);
  const handler = worker.indexOf("export async function handleAgentWorker");
  const gate = worker.indexOf("isCooWorkerExecutionAllowed(process.env.VERCEL_ENV,process.env.COO_PREVIEW_DB_ISOLATED)", handler);
  const scanCall = worker.indexOf("const auditScan=await inspectRetryTransitionAuditGaps()", handler);
  assert.ok(gate > handler && scanCall > gate);
});


test("E14.18: retry audit scan enforces a cross-source query budget and emits safe query counts", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const start = worker.indexOf("async function inspectRetryTransitionAuditGaps");
  const end = worker.indexOf("async function inspectLeaseRecoveryState", start);
  const scan = worker.slice(start, end);
  assert.match(worker, /RetryAuditScanQueryBudget/);
  assert.ok(worker.includes("budget.consume(source)"));
  assert.match(scan, /query_budget_exhausted/);
  assert.match(scan, /query_failed/);
  assert.match(scan, /queryStats:budget\.snapshot\(\)/);
  assert.match(worker, /COO_RETRY_AUDIT_SCAN_SUMMARY/);
  assert.match(worker, /queryCount:auditScan\.queryStats\.total/);
  assert.match(worker, /queryCounts:auditScan\.queryStats\.bySource/);
  const summaryStart = worker.indexOf("COO_RETRY_AUDIT_SCAN_SUMMARY");
  const summaryEnd = worker.indexOf("COO_RETRY_AUDIT_SCAN_INCOMPLETE", summaryStart);
  const summary = worker.slice(summaryStart, summaryEnd);
  assert.ok(summaryStart >= 0 && summaryEnd > summaryStart);
  assert.doesNotMatch(summary, /missionId|workspaceId|transitionId|leaseToken/);
});
