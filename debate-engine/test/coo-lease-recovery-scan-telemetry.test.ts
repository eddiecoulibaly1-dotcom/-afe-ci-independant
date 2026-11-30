import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { summarizeLeaseRecoveryScan } from "../src/autonomous-agents/coo-lease-recovery-scan.js";

test("E14.09: scan telemetry summarizes counts, anomalies and truncation", () => {
  const summary = summarizeLeaseRecoveryScan({
    scannedEvents: 87,
    scannedMissions: 61,
    anomalies: [
      { code: "missing_recovery_event", severity: "critical", workspaceId: "tenant-secret", missionId: "mission-secret", details: "missing audit" },
      { code: "missing_recovery_event", severity: "critical", workspaceId: "tenant-secret", missionId: "mission-secret-2", details: "missing audit" },
      { code: "duplicate_recovery_event", severity: "warning", workspaceId: "tenant-secret", missionId: "mission-secret-3", details: "duplicate" },
    ],
    eventsLimitReached: true,
    missionsLimitReached: false,
    durationMs: 1234,
  });
  assert.deepEqual(summary, {
    scannedEvents: 87,
    scannedMissions: 61,
    anomalyCount: 3,
    anomalyCounts: { missing_recovery_event: 2, duplicate_recovery_event: 1 },
    eventsLimitReached: true,
    missionsLimitReached: false,
    durationMs: 1234,
  });
});

test("E14.09: telemetry summary omits tenant, mission, event and secret identifiers", () => {
  const summary = summarizeLeaseRecoveryScan({
    scannedEvents: 1,
    scannedMissions: 1,
    anomalies: [{ code: "recovery_event_state_diverged", severity: "critical", workspaceId: "workspace-abc", missionId: "mission-xyz", eventId: "event-id", details: "token=secret" }],
    eventsLimitReached: false,
    missionsLimitReached: false,
    durationMs: 20,
  });
  const serialized = JSON.stringify(summary);
  for (const sensitive of ["workspace-abc", "mission-xyz", "event-id", "secret"]) assert.equal(serialized.includes(sensitive), false);
  assert.equal(summary.anomalyCount, 1);
});

test("E14.09: runtime emits count-only summary after gate and redacts anomaly detail logs", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const scanModule = await readFile(new URL("../src/autonomous-agents/coo-lease-recovery-scan.ts", import.meta.url), "utf8");
  const scannerStart = worker.indexOf("async function inspectLeaseRecoveryState");
  const scannerEnd = worker.indexOf("export async function handleAgentWorker", scannerStart);
  const scanner = worker.slice(scannerStart, scannerEnd);
  const handlerStart = worker.indexOf("export async function handleAgentWorker");
  const gate = worker.indexOf("isCooWorkerExecutionAllowed(process.env.VERCEL_ENV,process.env.COO_PREVIEW_DB_ISOLATED)", handlerStart);
  const summaryLog = worker.indexOf('console.info("COO_LEASE_RECOVERY_SCAN_SUMMARY"', handlerStart);
  const detailLog = worker.indexOf('console.warn("COO_LEASE_RECOVERY_RECONCILIATION"', handlerStart);
  const failureLog = worker.indexOf('console.warn("COO_LEASE_RECOVERY_SCAN_FAILED"', handlerStart);
  assert.ok(scannerStart >= 0 && scannerEnd > scannerStart);
  assert.ok(handlerStart >= 0 && gate > handlerStart && summaryLog > gate && detailLog > summaryLog && failureLog > detailLog);
  const detailLogEnd = worker.indexOf("catch(recoveryScanError", detailLog);
  const detailLogStatement = worker.slice(detailLog, detailLogEnd);
  assert.match(detailLogStatement, /anomalyCount/);
  assert.match(detailLogStatement, /anomalyCounts/);
  assert.match(detailLogStatement, /criticalCount/);
  assert.match(detailLogStatement, /warningCount/);
  assert.doesNotMatch(detailLogStatement, /JSON\\.stringify\\(recoveryScan\\.anomalies\\)/);
  assert.doesNotMatch(detailLogStatement, /workspaceId|missionId|eventId|details/);
  assert.match(scanner, /summarizeLeaseRecoveryScan/);
  assert.match(worker, /scannedEvents/);
  assert.match(scanModule, /anomalyCounts/);
});


test("E14.13: unknown and prototype-sensitive anomaly codes are grouped without exposing raw keys", () => {
  const summary = summarizeLeaseRecoveryScan({
    scannedEvents: 2,
    scannedMissions: 1,
    anomalies: [
      { code: "missing_recovery_event" },
      { code: "__proto__" },
      { code: "constructor" },
      { code: "prototype" },
      { code: "arbitrary-user-key" },
    ],
    eventsLimitReached: false,
    missionsLimitReached: false,
    durationMs: 3,
  });
  assert.deepEqual(summary.anomalyCounts, { missing_recovery_event: 1, unknown: 4 });
  const serialized = JSON.stringify(summary);
  for (const rawKey of ["__proto__", "constructor", "prototype", "arbitrary-user-key"]) assert.equal(serialized.includes(rawKey), false);
  assert.equal((Object.prototype as any).polluted, undefined);
});

test("E14.13: non-finite and negative telemetry numbers normalize to zero and large values clamp", () => {
  const summary = summarizeLeaseRecoveryScan({
    scannedEvents: Number.NaN,
    scannedMissions: Number.POSITIVE_INFINITY,
    anomalies: [{ code: "duplicate_recovery_event" }],
    eventsLimitReached: false,
    missionsLimitReached: false,
    durationMs: Number.NEGATIVE_INFINITY,
  });
  assert.equal(summary.scannedEvents, 0);
  assert.equal(summary.scannedMissions, 0);
  assert.equal(summary.durationMs, 0);
  assert.equal(summary.anomalyCount, 1);
  const large = summarizeLeaseRecoveryScan({
    scannedEvents: Number.MAX_VALUE,
    scannedMissions: 9.9,
    anomalies: [],
    eventsLimitReached: false,
    missionsLimitReached: false,
    durationMs: 5.9,
  });
  assert.equal(large.scannedEvents, Number.MAX_SAFE_INTEGER);
  assert.equal(large.scannedMissions, 9);
  assert.equal(large.durationMs, 5);
});


test("E14.14: runtime reconciliation warnings contain only aggregate metrics and code counts", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const warningStart = worker.indexOf('console.warn("COO_LEASE_RECOVERY_RECONCILIATION"');
  const warningEnd = worker.indexOf("catch(recoveryScanError", warningStart);
  const warning = worker.slice(warningStart, warningEnd);
  assert.ok(warningStart >= 0 && warningEnd > warningStart);
  assert.match(warning, /anomalyCount/);
  assert.match(warning, /anomalyCounts/);
  assert.match(warning, /criticalCount/);
  assert.match(warning, /warningCount/);
  for (const field of ["workspaceId", "missionId", "eventId", "details", "payload"]) assert.equal(warning.includes(field), false);
});
