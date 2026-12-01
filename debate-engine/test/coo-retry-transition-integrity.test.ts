import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRetryTransitionId, classifyRetryTransitionState } from "../src/autonomous-agents/retry-transition-integrity.js";

test("transition IDs are stable for one lease attempt and isolated by lease and kind", () => {
  const base = { workspaceId: "workspace-1", missionId: "mission-1", attempt: 2, leaseToken: "lease-secret", kind: "failure" as const };
  const id = createRetryTransitionId(base);
  assert.equal(id, createRetryTransitionId(base));
  assert.notEqual(id, createRetryTransitionId({ ...base, leaseToken: "another-lease" }));
  assert.notEqual(id, createRetryTransitionId({ ...base, kind: "deliberation_incomplete" }));
  assert.match(id, /^[a-f0-9]{32}$/);
});

test("reconciliation recognizes a committed retry transition with exact attempt and schedule", () => {
  const intent = { transitionId: "x", missionId: "m", workspaceId: "w", attempt: 3, maxAttempts: 5, plannedStatus: "queued" as const, plannedRunAfter: "2026-11-30T14:01:00.000Z", failureCode: "TIMEOUT", finalEventType: "mission.retry_scheduled" as const, retryable: true };
  assert.equal(classifyRetryTransitionState(intent, { status: "queued", attempt_count: 3, failure_code: "TIMEOUT", run_after: "2026-11-30T14:01:00Z" }), "committed");
});

test("reconciliation does not misclassify an unchanged running mission as committed", () => {
  const intent = { transitionId: "x", missionId: "m", workspaceId: "w", attempt: 3, maxAttempts: 5, plannedStatus: "queued" as const, plannedRunAfter: "2026-11-30T14:01:00.000Z", failureCode: "TIMEOUT", finalEventType: "mission.retry_scheduled" as const, retryable: true };
  assert.equal(classifyRetryTransitionState(intent, { status: "running", attempt_count: 3, failure_code: null, run_after: null }), "not_committed");
});

test("reconciliation detects status, attempt, failure-code or schedule divergence", () => {
  const intent = { transitionId: "x", missionId: "m", workspaceId: "w", attempt: 3, maxAttempts: 5, plannedStatus: "queued" as const, plannedRunAfter: "2026-11-30T14:01:00.000Z", failureCode: "TIMEOUT", finalEventType: "mission.retry_scheduled" as const, retryable: true };
  assert.equal(classifyRetryTransitionState(intent, { status: "failed", attempt_count: 3, failure_code: "TIMEOUT", run_after: null }), "diverged");
  assert.equal(classifyRetryTransitionState(intent, { status: "queued", attempt_count: 4, failure_code: "TIMEOUT", run_after: intent.plannedRunAfter }), "diverged");
  assert.equal(classifyRetryTransitionState(intent, { status: "queued", attempt_count: 3, failure_code: "OTHER", run_after: intent.plannedRunAfter }), "diverged");
  assert.equal(classifyRetryTransitionState(intent, { status: "queued", attempt_count: 3, failure_code: "TIMEOUT", run_after: "2026-11-30T14:02:00Z" }), "diverged");
});

test("terminal failure intent records a non-future run_after timestamp", () => {
  const terminalStamp = "2026-11-30T16:40:00.000Z";
  const intent = { transitionId: "x", missionId: "m", workspaceId: "w", attempt: 3, maxAttempts: 3, plannedStatus: "failed" as const, plannedRunAfter: terminalStamp, failureCode: "REMOTE_CLIENT_ERROR", finalEventType: "mission.failed" as const, retryable: false };
  assert.equal(classifyRetryTransitionState(intent, { status: "failed", attempt_count: 3, failure_code: "REMOTE_CLIENT_ERROR", run_after: "2026-11-30T16:40:00Z" }), "committed");
  assert.equal(classifyRetryTransitionState(intent, { status: "failed", attempt_count: 3, failure_code: "REMOTE_CLIENT_ERROR", run_after: "2026-11-30T16:40:01Z" }), "diverged");
});

test("worker writes intent before atomic retry RPC; final audit is written inside the RPC", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const failureStart = worker.indexOf("async function recordFailure");
  const failureRpc = worker.indexOf('rpc/record_afe_agent_mission_retry_transition_atomic', failureStart);
  const failureIntent = worker.indexOf('ensureRetryTransitionEvent(claim,"mission.retry_transition_intent"', failureStart);
  assert.ok(failureStart >= 0 && failureIntent < failureRpc);
  const incompleteStart = worker.indexOf("async function recordIncompleteDeliberation");
  const incompleteRpc = worker.indexOf('rpc/record_afe_agent_mission_retry_transition_atomic', incompleteStart);
  const incompleteIntent = worker.indexOf('ensureRetryTransitionEvent(claim,"mission.retry_transition_intent"', incompleteStart);
  assert.ok(incompleteIntent > incompleteStart && incompleteIntent < incompleteRpc);
  assert.doesNotMatch(worker.slice(failureStart, incompleteStart), /method:"PATCH"/);
  assert.doesNotMatch(worker.slice(incompleteStart, worker.indexOf("async function inspectRetryTransitionAuditGaps")), /method:"PATCH"/);
});

test("terminal failures use a past schedule and queued retries have a scheduling margin", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const failure = worker.slice(worker.indexOf("async function recordFailure"), worker.indexOf("async function recordIncompleteDeliberation"));
  const incomplete = worker.slice(worker.indexOf("async function recordIncompleteDeliberation"), worker.indexOf("async function inspectRetryTransitionAuditGaps"));
  assert.match(failure, /plannedRunAfter=terminal\?new Date\(Date.now\(\)-1000\)\.toISOString\(\):new Date\(Date.now\(\)\+scheduledDelay\*1000\)\.toISOString\(\)/);
  assert.match(failure, /p_run_after:plannedRunAfter/);
  assert.match(incomplete, /plannedRunAfter=terminal\?new Date\(Date.now\(\)-1000\)\.toISOString\(\):new Date\(Date.now\(\)\+scheduledDelay\*1000\)\.toISOString\(\)/);
  assert.match(incomplete, /p_run_after:plannedRunAfter/);
  assert.match(failure, /scheduledDelay=Math\.max\(delay,5\)/);
  assert.match(incomplete, /scheduledDelay=Math\.max\(delay,5\)/);
});

test("retry audit scanner paginates bounded sources, fails closed, and remains read-only behind isolation gate", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const scanner = await readFile(new URL("../src/autonomous-agents/retry-audit-scan.ts", import.meta.url), "utf8");
  assert.match(scanner, /created_at=gte/);
  assert.match(scanner, /created_at=lte/);
  assert.match(scanner, /fetchBoundedPages/);
  assert.match(scanner, /DEFAULT_PAGE_SIZES/);
  assert.match(scanner, /DEFAULT_MAX_ROWS/);
  assert.match(scanner, /order=created_at.desc,id.desc/);
  assert.match(scanner, /order=created_at.asc,id.asc/);
  assert.match(scanner, /order=id.asc/);
  assert.match(scanner, /missionChunks/);
  assert.match(scanner, /workspaceMissionGroups/);
  assert.match(scanner, /workspaceChunk/);
  assert.match(scanner, /incomplete:\s*true/);
  assert.match(scanner, /findings:\s*\[\]/);
  assert.match(scanner, /seenTransitions\s*=\s*new Set/);
  assert.match(scanner, /mission.retry_transition_aborted/);
  assert.doesNotMatch(scanner, /method:"POST"|method:"PATCH"|dispatch_afe_agent_messages|reap_expired_afe_agent_mission_leases/);
  assert.match(worker, /Range-Unit/);
  assert.match(worker, /"Range":offset\+"-"\+end/);
  assert.match(worker, /COO_RETRY_AUDIT_SCAN_INCOMPLETE/);
  const handlerStart = worker.indexOf("export async function handleAgentWorker");
  const gate = worker.indexOf("isCooWorkerExecutionAllowed(process.env.VERCEL_ENV,process.env.COO_PREVIEW_DB_ISOLATED)", handlerStart);
  const scanCall = worker.indexOf("const auditScan=await inspectRetryTransitionAuditGaps()", handlerStart);
  assert.ok(handlerStart >= 0 && gate > handlerStart && scanCall > gate);
  assert.match(worker, /COO_RETRY_AUDIT_GAP/);
});


test("transition audit query deduplicates event evidence by stable transition id", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  assert.match(worker, /payload->>transitionId=eq/);
  assert.match(worker, /createRetryTransitionId/);
});


test("E14.15: retry audit gap runtime logs expose aggregate counts only", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const gapStart = worker.indexOf('console.warn("COO_RETRY_AUDIT_GAP"');
  const gapEnd = worker.indexOf("const recoveryScan=await inspectLeaseRecoveryState()", gapStart);
  const gapLog = worker.slice(gapStart, gapEnd);
  assert.ok(gapStart >= 0 && gapEnd > gapStart);
  assert.match(gapLog, /summarizeRetryAuditGapFindings/);
  assert.match(gapLog, /JSON\\.stringify\\(summarizeRetryAuditGapFindings\\(auditGaps\\)\\)/);
  assert.doesNotMatch(gapLog, /JSON\\.stringify\\(auditGaps\\)|auditGaps\\.filter/);
  const telemetry = await readFile(new URL("../src/autonomous-agents/retry-audit-scan-telemetry.ts", import.meta.url), "utf8");
  assert.match(telemetry, /count:findings.length/);
  assert.match(telemetry, /missingMissionCount/);
  assert.match(telemetry, /divergedCount/);
  assert.doesNotMatch(telemetry, /transitionId|missionId|workspaceId|failureCode|plannedRunAfter/);
  for (const field of ["transitionId", "missionId", "workspaceId", "failureCode", "plannedRunAfter"]) assert.equal(gapLog.includes(field), false);
  const failureStart = worker.indexOf('console.warn("COO_RETRY_AUDIT_SCAN_FAILED"');
  const failureEnd = worker.indexOf("const recoveryScan=await inspectLeaseRecoveryState()", failureStart);
  const failureLog = worker.slice(failureStart, failureEnd);
  assert.match(failureLog, /error:"scan_failed"/);
  assert.doesNotMatch(failureLog, /auditError\.message/);
});


test("E14.16: retry audit gap findings are suppressed whenever a bounded scan is incomplete", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const scanner = await readFile(new URL("../src/autonomous-agents/retry-audit-scan.ts", import.meta.url), "utf8");
  const callStart = worker.indexOf("const auditScan=await inspectRetryTransitionAuditGaps()");
  const callEnd = worker.indexOf("const recoveryScan=await inspectLeaseRecoveryState()", callStart);
  const call = worker.slice(callStart, callEnd);
  assert.match(scanner, /incomplete:\s*true/);
  assert.match(scanner, /findings:\s*\[\]/);
  assert.match(call, /COO_RETRY_AUDIT_SCAN_INCOMPLETE/);
  assert.match(call, /auditScan\.findings/);
  assert.doesNotMatch(call, /COO_RETRY_AUDIT_GAP.*auditScan\.sources/);
});

test("E14.29: deterministic retry transition state matrix holds across 25 attempts and terminal retries", () => {
  for (let attempt = 1; attempt <= 25; attempt++) {
    const queuedRunAfter = new Date(Date.UTC(2026, 10, 30, 15, 1, attempt)).toISOString();
    const queuedIntent = {
      transitionId: "queued-property-" + attempt,
      missionId: "mission-property-" + attempt,
      workspaceId: "workspace-property-" + attempt,
      attempt,
      maxAttempts: attempt + 2,
      plannedStatus: "queued" as const,
      plannedRunAfter: queuedRunAfter,
      failureCode: "TIMEOUT",
      finalEventType: "mission.retry_scheduled" as const,
      retryable: true,
    };
    const committedQueued = {
      status: "queued",
      attempt_count: attempt,
      failure_code: "TIMEOUT",
      run_after: queuedRunAfter,
    };
    assert.equal(classifyRetryTransitionState(queuedIntent, committedQueued), "committed");
    assert.equal(classifyRetryTransitionState(queuedIntent, {
      status: "running", attempt_count: attempt, failure_code: null, run_after: null,
    }), "not_committed");
    assert.equal(classifyRetryTransitionState(queuedIntent, null), "diverged");
    assert.equal(classifyRetryTransitionState(queuedIntent, { ...committedQueued, status: "failed" }), "diverged");
    assert.equal(classifyRetryTransitionState(queuedIntent, { ...committedQueued, attempt_count: attempt + 1 }), "diverged");
    assert.equal(classifyRetryTransitionState(queuedIntent, { ...committedQueued, failure_code: "OTHER" }), "diverged");
    assert.equal(classifyRetryTransitionState(queuedIntent, {
      ...committedQueued, run_after: new Date(Date.parse(queuedRunAfter) + 1000).toISOString(),
    }), "diverged");

    const terminalRunAfter = "2026-11-30T15:00:00.000Z";
    const terminalIntent = {
      ...queuedIntent,
      transitionId: "terminal-property-" + attempt,
      plannedStatus: "failed" as const,
      plannedRunAfter: terminalRunAfter,
      maxAttempts: attempt,
      finalEventType: "mission.failed" as const,
      retryable: false,
    };
    const committedTerminal = {
      status: "failed",
      attempt_count: attempt,
      failure_code: "TIMEOUT",
      run_after: terminalRunAfter,
    };
    assert.equal(classifyRetryTransitionState(terminalIntent, committedTerminal), "committed");
    assert.equal(classifyRetryTransitionState(terminalIntent, {
      ...committedTerminal, run_after: "2026-11-30T15:01:00.000Z",
    }), "diverged");
  }
});
