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

test("E14.09: runtime emits a count-only summary after the gated scan and retains detailed warnings", async () => {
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
  assert.match(scanner, /summarizeLeaseRecoveryScan/);
  assert.match(worker, /scannedEvents/);
  assert.match(scanModule, /anomalyCounts/);
});
