import test from "node:test";
import assert from "node:assert/strict";
import { buildCooWorkerIdentityIntegrityReport } from "../src/coo-worker-identity-integrity.js";

const at = (minute: number) => new Date(Date.UTC(2026, 10, 29, 0, minute)).toISOString();
const acquire = (id: string, agent: string, owner: string, token: number, attempt: number, time: string) => ({
  id,
  mission_id: "mission-1",
  agent_id: agent,
  actor_type: "system",
  event_type: "mission.lease_acquired",
  created_at: time,
  payload: { leaseOwnerId: owner, fencingToken: token, attempt, leaseExpiresAt: at(30) }
});
const mutation = (id: string, agent: string, owner: string, token: number, attempt: number, time: string) => ({
  id,
  mission_id: "mission-1",
  agent_id: agent,
  actor_type: "worker",
  event_type: "mission.deliverables.submitted",
  created_at: time,
  payload: { leaseOwnerId: owner, fencingToken: token, attempt, workerId: agent }
});

test("accepts worker mutation correlated to current lease owner and agent", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-b" }],
    events: [acquire("acq-b", "agent-b", "owner-b", 2, 2, at(2)), mutation("write-b", "agent-b", "owner-b", 2, 2, at(3))]
  });
  assert.equal(report.summary.findingCount, 0);
});

test("detects stale worker, lease owner and attempt after replacement", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-b" }],
    events: [
      acquire("acq-a", "agent-a", "owner-a", 1, 1, at(0)),
      acquire("acq-b", "agent-b", "owner-b", 2, 2, at(2)),
      mutation("write-a-late", "agent-a", "owner-a", 1, 1, at(3))
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_STALE_WORKER_MUTATION_AGENT_MISMATCH" && f.severity === "high"));
  assert.ok(report.findings.some(f => f.code === "COO_STALE_WORKER_MUTATION_OWNER_MISMATCH"));
  assert.ok(report.findings.some(f => f.code === "COO_STALE_WORKER_MUTATION_ATTEMPT"));
  assert.equal(report.summary.staleWorkerMutationCount, 1);
});

test("flags worker mutation with missing row identity even if payload names a worker", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-a" }],
    events: [
      acquire("acq-a", "agent-a", "owner-a", 1, 1, at(0)),
      { ...mutation("write-missing-row-agent", "agent-a", "owner-a", 1, 1, at(2)), agent_id: null }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_WORKER_MUTATION_AGENT_ID_MISSING"));
});

test("flags contradictory worker identity between event row and payload", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-a" }],
    events: [
      acquire("acq-a", "agent-a", "owner-a", 1, 1, at(0)),
      { ...mutation("write-conflict", "agent-a", "owner-a", 1, 1, at(2)), payload: { leaseOwnerId: "owner-a", fencingToken: 1, attempt: 1, workerId: "agent-b" } }
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_WORKER_EVENT_ACTOR_ID_MISMATCH"));
});

test("downgrades stale-worker findings when event or mission coverage is partial", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-b" }],
    events: [
      acquire("acq-a", "agent-a", "owner-a", 1, 1, at(0)),
      acquire("acq-b", "agent-b", "owner-b", 2, 2, at(2)),
      mutation("write-a-late", "agent-a", "owner-a", 1, 1, at(3))
    ],
    coverage: { eventsTruncated: true }
  });
  assert.equal(report.findings.find(f => f.code === "COO_STALE_WORKER_MUTATION_AGENT_MISMATCH")?.severity, "medium");
});

test("does not flag non-worker events as worker mutations", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-a" }],
    events: [{ mission_id: "mission-1", event_type: "mission.deliverables.submitted", actor_type: "system", agent_id: null, created_at: at(2), payload: {} }]
  });
  assert.equal(report.summary.findingCount, 0);
});

test("flags worker mutations without server timestamps as incomplete temporal evidence", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-a" }],
    events: [{ ...mutation("write-no-time", "agent-a", "owner-a", 1, 1, at(2)), created_at: null }]
  });
  assert.ok(report.findings.some(f => f.code === "COO_WORKER_MUTATION_TIMESTAMP_MISSING" && f.severity === "medium"));
});

test("flags worker writes after an explicit lease release", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-a" }],
    events: [
      acquire("acq-a", "agent-a", "owner-a", 1, 1, at(0)),
      { id: "release-a", mission_id: "mission-1", agent_id: "agent-a", actor_type: "system", event_type: "mission.lease_released", created_at: at(2), payload: { leaseOwnerId: "owner-a", fencingToken: 1, attempt: 1 } },
      mutation("write-after-release", "agent-a", "owner-a", 1, 1, at(3))
    ]
  });
  assert.ok(report.findings.some(f => f.code === "COO_STALE_WORKER_MUTATION_AFTER_LEASE_RELEASE"));
});

test("deduplicates legacy claimed event when enriched lease acquisition exists for the same attempt", () => {
  const report = buildCooWorkerIdentityIntegrityReport({
    missions: [{ id: "mission-1", agent_id: "agent-a" }],
    events: [
      { id: "claim-legacy", mission_id: "mission-1", event_type: "mission.claimed", created_at: at(0), payload: { workerId: "agent-a", attempt: 1 } },
      acquire("lease-enriched", "agent-a", "owner-a", 1, 1, at(0)),
      mutation("write-a", "agent-a", "owner-a", 1, 1, at(1))
    ]
  });
  assert.equal(report.summary.findingCount, 0);
});
