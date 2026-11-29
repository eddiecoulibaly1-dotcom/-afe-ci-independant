import test from "node:test";
import assert from "node:assert/strict";
import { buildCooLeaseFencingIntegrityReport } from "../src/coo-lease-fencing-integrity.js";
import { buildCooRunReconciliation } from "../src/coo-reconciliation.js";

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 29, 0, minutes)).toISOString();
const claim = (id: string, mission: string, owner: string, token: number, time: string, expiry: string) => ({
  id, mission_id: mission, event_type: "mission.lease_acquired", created_at: time,
  payload: { workerId: owner, fencingToken: token, leaseExpiresAt: expiry }
});

test("accepts sequential leases with monotone fencing and non-overlapping expiry", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim-a", "m1", "worker-a", 10, at(0), at(5)),
    { id: "renew-a", mission_id: "m1", event_type: "mission.lease_renewed", created_at: at(3), payload: { workerId: "worker-a", fencingToken: 10, leaseExpiresAt: at(8) } },
    claim("claim-b", "m1", "worker-b", 11, at(9), at(14)),
    { id: "write-b", mission_id: "m1", event_type: "mission.task_updated", created_at: at(10), payload: { workerId: "worker-b", fencingToken: 11, leaseExpiresAt: at(14) } }
  ] });
  assert.equal(report.summary.findingCount, 0);
});

test("detects a fencing token regression in timestamp order", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim-a", "m1", "worker-a", 4, at(0), at(5)),
    claim("claim-b", "m1", "worker-b", 3, at(6), at(11))
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_FENCING_TOKEN_NON_MONOTONIC" && f.severity === "high"));
});

test("detects token reuse across different lease owners", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim-a", "m1", "worker-a", 7, at(0), at(5)),
    claim("claim-b", "m1", "worker-b", 7, at(6), at(11))
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_FENCING_TOKEN_REUSED_FOR_DIFFERENT_OWNER"));
});

test("detects overlapping leases when the new owner lacks a fresh fencing token", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim-a", "m1", "worker-a", 4, at(0), at(8)),
    claim("claim-b", "m1", "worker-b", 4, at(3), at(10))
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_OWNER_OVERLAP_WITHOUT_FRESH_FENCE"));
});

test("detects stale mutation after a newer lease was acquired", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim-a", "m1", "worker-a", 1, at(0), at(4)),
    claim("claim-b", "m1", "worker-b", 2, at(5), at(10)),
    { id: "stale-write", mission_id: "m1", event_type: "mission.task_updated", created_at: at(6), payload: { workerId: "worker-a", fencingToken: 1, leaseExpiresAt: at(4) } }
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_STALE_FENCING_TOKEN_ON_MUTATION"));
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_OWNER_MISMATCH_ON_MUTATION"));
});

test("detects a mutation recorded after its lease expiry", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim-a", "m1", "worker-a", 5, at(0), at(1)),
    { id: "expired-write", mission_id: "m1", event_type: "mission.deliverables.submitted", created_at: at(2), payload: { workerId: "worker-a", fencingToken: 5, leaseExpiresAt: at(1) } }
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_EXPIRED_AT_MUTATION"));
});

test("flags lease claim with owner but no fencing token", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    { id: "claim", mission_id: "m1", event_type: "mission.lease_acquired", created_at: at(0), payload: { workerId: "worker-a", leaseExpiresAt: at(5) } }
  ] });
  assert.equal(report.findings.find(f => f.code === "COO_LEASE_CLAIM_FENCING_TOKEN_MISSING")?.severity, "medium");
});

test("downgrades high-confidence lease findings when event coverage is partial", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim-a", "m1", "worker-a", 4, at(0), at(5)),
    claim("claim-b", "m1", "worker-b", 3, at(6), at(11))
  ], coverage: { eventsTruncated: true } });
  assert.equal(report.findings.find(f => f.code === "COO_LEASE_FENCING_TOKEN_NON_MONOTONIC")?.severity, "medium");
  assert.equal(report.coverage.partial, true);
});

test("ignores unrelated events and reports empty lease-acquisition metadata", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    { id: "plain", mission_id: "m1", event_type: "mission.note_added", created_at: at(0), payload: { text: "No lease details" } },
    { id: "claim", mission_id: "m1", event_type: "mission.lease_acquired", created_at: at(1), payload: {} }
  ] });
  assert.equal(report.findings.some(f => f.eventIds.includes("plain")), false);
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_CLAIM_WORKER_ID_MISSING" && f.eventIds.includes("claim")));
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_CLAIM_FENCING_TOKEN_MISSING" && f.eventIds.includes("claim")));
});

test("flags lease acquisition with fencing token but no worker identity", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    { id: "claim", mission_id: "m1", event_type: "mission.lease_acquired", created_at: at(0), payload: { fencingToken: 8 } }
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_CLAIM_WORKER_ID_MISSING"));
  assert.equal(report.findings.some(f => f.code === "COO_LEASE_FENCING_TOKEN_INVALID"), false);
});

test("integrates lease/fencing findings into run reconciliation", () => {
  const report = buildCooRunReconciliation({
    runs: [{ id: "run-1", status: "dispatched", missions_created: 1, plan: { dispatched: [{ missionId: "m1", taskCount: 0 }] } }],
    missions: [{ id: "m1", status: "running", input_context: { cooRunId: "run-1" } }],
    tasks: [],
    events: [{ id: "claim", mission_id: "m1", event_type: "mission.lease_acquired", created_at: at(0), payload: { workerId: "worker-a" } }]
  });
  const finding = report.findings.find(f => f.code === "COO_LEASE_CLAIM_FENCING_TOKEN_MISSING");
  assert.equal(finding?.runId, "run-1");
  assert.equal(finding?.missionId, "m1");
});


test("flags worker-attributed mutation without fencing token", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim", "m1", "worker-a", 5, at(0), at(5)),
    { id: "write", mission_id: "m1", event_type: "mission.task_updated", created_at: at(1), payload: { workerId: "worker-a" } }
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_MUTATION_FENCING_TOKEN_MISSING"));
});

test("uses the acquired lease expiry when a mutation omits its expiry field", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim", "m1", "worker-a", 5, at(0), at(1)),
    { id: "write", mission_id: "m1", event_type: "mission.task_updated", created_at: at(2), payload: { workerId: "worker-a", fencingToken: 5 } }
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_EXPIRED_AT_MUTATION"));
});

test("flags malformed fencing token on a lease-context mutation", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    claim("claim", "m1", "worker-a", 5, at(0), at(5)),
    { id: "write", mission_id: "m1", event_type: "mission.task_updated", created_at: at(1), payload: { workerId: "worker-a", fencingToken: "not-a-number" } }
  ] });
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_MUTATION_FENCING_TOKEN_INVALID"));
});


test("does not treat opaque lease identifiers as numeric fencing tokens", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    { id: "claim", mission_id: "m1", event_type: "mission.lease_acquired", created_at: at(0), payload: { workerId: "worker-a", leaseToken: "opaque-lease-id" } }
  ] });
  assert.equal(report.findings.some(f => f.code === "COO_LEASE_FENCING_TOKEN_INVALID"), false);
  assert.ok(report.findings.some(f => f.code === "COO_LEASE_CLAIM_FENCING_TOKEN_MISSING"));
});


test("reports missing acquisition/renewal event coverage instead of silently passing", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    { id: "reaper", mission_id: "m1", event_type: "mission.lease_expired_retry_scheduled", created_at: at(0), payload: { attempt: 1, maxAttempts: 3, recoveredStatus: "queued" } },
    { id: "noise", mission_id: "m1", event_type: "mission.note_added", created_at: at(1), payload: {} }
  ] });
  const finding = report.findings.find(f => f.code === "COO_LEASE_FENCING_LIFECYCLE_EVENT_COVERAGE_MISSING");
  assert.equal(finding?.severity, "medium");
  assert.equal(finding?.missionIds.length, 0);
});


test("deduplicates legacy claim event when an enriched lease acquisition exists for the same attempt", () => {
  const report = buildCooLeaseFencingIntegrityReport({ events: [
    { id: "legacy", mission_id: "m1", event_type: "mission.claimed", created_at: at(1), payload: { attempt: 2, trigger: "cron" } },
    { id: "acquired", mission_id: "m1", event_type: "mission.lease_acquired", created_at: at(1), payload: { attempt: 2, leaseOwnerId: "owner-2", fencingToken: 2, leaseExpiresAt: at(5) } },
    { id: "renewed", mission_id: "m1", event_type: "mission.lease_renewed", created_at: at(3), payload: { attempt: 2, leaseOwnerId: "owner-2", fencingToken: 2, leaseExpiresAt: at(8) } }
  ] });
  assert.equal(report.findings.some(f => f.code === "COO_LEASE_CLAIM_WORKER_ID_MISSING"), false);
  assert.equal(report.findings.some(f => f.code === "COO_LEASE_CLAIM_FENCING_TOKEN_MISSING"), false);
  assert.equal(report.summary.findingCount, 0);
});
