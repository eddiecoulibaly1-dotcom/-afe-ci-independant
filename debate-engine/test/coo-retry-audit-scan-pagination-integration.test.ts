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
  assert.match(scan, /findings:\[\],incomplete:true,sources:\["intents"\]/);
  assert.match(scan, /findings:\[\],incomplete:true,sources:\["related_events"\]/);
  assert.match(scan, /findings:\[\],incomplete:true,sources:\["missions"\]/);
  assert.match(scan, /workspace_id===intentEvent\.workspace_id&&e\.mission_id===intentEvent\.mission_id/);
  assert.doesNotMatch(scan, /method:"POST"|method:"PATCH"/);
  const handler = worker.indexOf("export async function handleAgentWorker");
  const gate = worker.indexOf("isCooWorkerExecutionAllowed(process.env.VERCEL_ENV,process.env.COO_PREVIEW_DB_ISOLATED)", handler);
  const scanCall = worker.indexOf("const auditScan=await inspectRetryTransitionAuditGaps()", handler);
  assert.ok(gate > handler && scanCall > gate);
});
