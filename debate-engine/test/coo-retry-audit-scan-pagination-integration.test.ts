import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("E14.17: worker uses Range headers and delegates bounded scans to the COO scanner module", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const scanner = await readFile(new URL("../src/autonomous-agents/retry-audit-scan.ts", import.meta.url), "utf8");
  assert.match(worker, /"Range":offset\+"-"\+end/);
  assert.match(worker, /"Range-Unit":"items"/);
  assert.match(worker, /scanRetryTransitionAuditGaps/);
  assert.match(scanner, /pageSizes\.intents/);
  assert.match(scanner, /pageSizes\.relatedEvents/);
  assert.match(scanner, /pageSizes\.missions/);
  assert.match(scanner, /maxRows\.intents/);
  assert.match(scanner, /maxRows\.relatedEvents/);
  assert.match(scanner, /maxRows\.missions/);
  assert.match(scanner, /created_at=lte/);
  assert.match(scanner, /scanStartedAt/);
  assert.match(scanner, /missionChunks/);
  assert.match(scanner, /workspaceMissionGroups/);\n  assert.match(scanner, /workspaceChunk/);
});

test("E14.17: incomplete scans suppress findings and worker remains read-only behind isolation gate", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const scanner = await readFile(new URL("../src/autonomous-agents/retry-audit-scan.ts", import.meta.url), "utf8");
  assert.match(scanner, /incomplete:\s*true/);
  assert.match(scanner, /findings:\s*\[\]/);
  assert.match(scanner, /row_limit_reached/);
  assert.match(scanner, /query_failed/);
  assert.match(scanner, /workspace_id\s*===\s*intentEvent\.workspace_id\s*&&\s*event\.mission_id\s*===\s*intentEvent\.mission_id/);
  assert.doesNotMatch(scanner, /method:"POST"|method:"PATCH"/);
  const handler = worker.indexOf("export async function handleAgentWorker");
  const gate = worker.indexOf("isCooWorkerExecutionAllowed(process.env.VERCEL_ENV,process.env.COO_PREVIEW_DB_ISOLATED)", handler);
  const scanCall = worker.indexOf("const auditScan=await inspectRetryTransitionAuditGaps()", handler);
  assert.ok(gate > handler && scanCall > gate);
});

test("E14.18: scanner query budget and telemetry stay source-only and minimized", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const scanner = await readFile(new URL("../src/autonomous-agents/retry-audit-scan.ts", import.meta.url), "utf8");
  const budget = await readFile(new URL("../src/autonomous-agents/retry-audit-scan-query-budget.ts", import.meta.url), "utf8");
  assert.match(scanner, /budget\.consume\(source\)/);
  assert.match(scanner, /query_budget_exhausted/);
  assert.match(scanner, /query_failed/);
  assert.match(scanner, /queryStats:\s*budget\.snapshot\(\)/);
  assert.match(budget, /DEFAULT_RETRY_AUDIT_SCAN_QUERY_BUDGET/);
  assert.match(worker, /COO_RETRY_AUDIT_SCAN_SUMMARY/);
  assert.match(worker, /queryCount:auditScan\.queryStats\.total/);
  assert.match(worker, /queryCounts:auditScan\.queryStats\.bySource/);
  assert.match(worker, /durationMs:auditScan\.durationMs/);
  const summaryStart = worker.indexOf("COO_RETRY_AUDIT_SCAN_SUMMARY");
  const summaryEnd = worker.indexOf("COO_RETRY_AUDIT_SCAN_INCOMPLETE", summaryStart);
  const summary = worker.slice(summaryStart, summaryEnd);
  assert.doesNotMatch(summary, /missionId|workspaceId|transitionId|leaseToken/);
});
