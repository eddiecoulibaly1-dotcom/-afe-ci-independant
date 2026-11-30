import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { reconcileLeaseRecoveryEvidence } from "../src/autonomous-agents/coo-lease-recovery-reconciliation.js";

const now = Date.parse("2026-11-30T18:00:00.000Z");
const workspace = "workspace-1";
const missionId = "mission-1";
const eventId = "event-1";
const updatedAt = "2026-11-30T17:59:58.000Z";
const createdAt = "2026-11-30T17:59:58.000Z";
function mission(overrides: Record<string, unknown> = {}) {
  return { id: missionId, workspace_id: workspace, status: "queued", attempt_count: 2, max_attempts: 4, failure_code: "WORKER_LEASE_EXPIRED", run_after: "2026-11-30T18:00:28.000Z", updated_at: updatedAt, ...overrides } as any;
}
function event(overrides: Record<string, unknown> = {}) {
  return { id: eventId, workspace_id: workspace, mission_id: missionId, event_type: "mission.lease_expired_retry_scheduled", payload: { attempt: 2, maxAttempts: 4, recoveredStatus: "queued", runAfter: "2026-11-30T18:00:28.000Z" }, created_at: createdAt, ...overrides } as any;
}

test("E14.07: consistent mission and recovery event produce no anomaly", () => {
  assert.deepEqual(reconcileLeaseRecoveryEvidence([mission()], [event()], { now }), []);
});

test("E14.07: detects event payload/type contradictions", () => {
  const invalid = event({ event_type: "mission.lease_expired_failed", payload: { attempt: 2, maxAttempts: 4, recoveredStatus: "queued", runAfter: "not-a-date" } });
  const found = reconcileLeaseRecoveryEvidence([mission()], [invalid], { now });
  assert.equal(found.filter((item) => item.code === "invalid_recovery_event_payload").length, 1);
});

test("E14.07: detects committed state/event divergence inside the transition window", () => {
  const found = reconcileLeaseRecoveryEvidence([mission({ status: "failed", run_after: "2026-11-30T18:00:29.000Z" })], [event()], { now });
  assert.equal(found.filter((item) => item.code === "recovery_event_state_diverged").length, 1);
});

test("E14.07: flags duplicate evidence without treating a later transition as a duplicate", () => {
  const duplicate = event({ id: "event-2" });
  const distinctTransition = event({ id: "event-3", payload: { attempt: 2, maxAttempts: 4, recoveredStatus: "queued", runAfter: "2026-11-30T18:01:00.000Z" }, created_at: "2026-11-30T18:00:30.000Z" });
  const found = reconcileLeaseRecoveryEvidence([mission()], [event(), duplicate, distinctTransition], { now });
  assert.equal(found.filter((item) => item.code === "duplicate_recovery_event").length, 1);
});

test("E14.07: detects a recent lease-recovered mission without audit evidence", () => {
  const found = reconcileLeaseRecoveryEvidence([mission()], [], { now });
  assert.equal(found.filter((item) => item.code === "missing_recovery_event").length, 1);
});

test("E14.07: avoids current-state false positives after a mission has progressed", () => {
  const progressed = mission({ status: "running", updated_at: "2026-11-30T17:50:00.000Z", failure_code: null });
  const laterEvent = event({ created_at: "2026-11-30T17:59:58.000Z" });
  const found = reconcileLeaseRecoveryEvidence([progressed], [laterEvent], { now });
  assert.equal(found.filter((item) => item.code === "recovery_event_state_diverged").length, 0);
  assert.equal(found.filter((item) => item.code === "missing_recovery_event").length, 0);
});

test("E14.07: detects orphaned and cross-workspace recovery evidence", () => {
  const orphan = event({ mission_id: "mission-missing" });
  const crossWorkspace = event({ id: "event-cross", workspace_id: "workspace-other" });
  const found = reconcileLeaseRecoveryEvidence([mission()], [orphan, crossWorkspace], { now });
  assert.equal(found.filter((item) => item.code === "recovery_event_orphaned_mission").length, 1);
  assert.equal(found.filter((item) => item.code === "recovery_event_workspace_mismatch").length, 1);
});

test("E14.07: reports when bounded evidence fetches hit limits", () => {
  const found = reconcileLeaseRecoveryEvidence([mission()], [event()], { now, eventsLimitReached: true, missionsLimitReached: true });
  assert.equal(found.filter((item) => item.code === "reconciliation_scan_limit_reached").length, 1);
});

test("E14.07: runtime scanner is read-only and runs only after the Preview worker safety gate", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const scannerStart = worker.indexOf("async function inspectLeaseRecoveryState");
  const scannerEnd = worker.indexOf("export async function handleAgentWorker", scannerStart);
  const scanner = worker.slice(scannerStart, scannerEnd);
  assert.ok(scannerStart >= 0 && scannerEnd > scannerStart);
  assert.doesNotMatch(scanner, /method:"POST"|method:"PATCH"|method:"DELETE"|rpc\/|dispatch_afe_agent_messages|reap_expired_afe_agent_mission_leases/);
  const handlerStart = worker.indexOf("export async function handleAgentWorker");
  const gate = worker.indexOf("isCooWorkerExecutionAllowed(process.env.VERCEL_ENV,process.env.COO_PREVIEW_DB_ISOLATED)", handlerStart);
  const scanCall = worker.indexOf("inspectLeaseRecoveryState()", handlerStart);
  assert.ok(handlerStart >= 0 && gate > handlerStart && scanCall > gate);
  assert.match(worker, /COO_LEASE_RECOVERY_RECONCILIATION/);
});
