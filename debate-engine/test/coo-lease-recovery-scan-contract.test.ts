import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchBoundedLeaseRecoveryEvidence,
  LeaseRecoveryScanError,
} from "../src/autonomous-agents/coo-lease-recovery-scan.js";

const eventRow = (id: string, missionId: string) => ({
  id,
  workspace_id: "workspace-test",
  mission_id: missionId,
  event_type: "mission.lease_expired_retry_scheduled",
  payload: {},
  created_at: "2026-11-30T18:00:00.000Z",
});
const missionRow = (id: string) => ({
  id,
  workspace_id: "workspace-test",
  status: "queued",
  attempt_count: 1,
  max_attempts: 3,
  failure_code: "WORKER_LEASE_EXPIRED",
  run_after: "2026-11-30T18:01:00.000Z",
  updated_at: "2026-11-30T18:00:00.000Z",
});

test("E14.11: non-array event response fails closed with a safe error", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return null;
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError
      && /events offset 0: invalid_response_shape/.test(error.message),
  );
});

test("E14.11: non-array mission response is not mistaken for an empty scan", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [];
    if (path.startsWith("afe_agent_missions?failure_code")) return { rows: [] };
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError
      && /missions offset 0: invalid_response_shape/.test(error.message),
  );
});

test("E14.11: malformed event rows reject the entire evidence scan", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [{ id: "e1", workspace_id: "w", event_type: "mission.lease_expired_failed", created_at: "2026-11-30T18:00:00.000Z" }];
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError
      && /events offset 0: invalid_row_shape/.test(error.message),
  );
});

test("E14.11: malformed mission timestamps and required fields reject scan", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [];
    if (path.startsWith("afe_agent_missions?failure_code")) return [{ ...missionRow("m1"), updated_at: "not-a-date" }];
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError
      && /missions offset 0: invalid_row_shape/.test(error.message),
  );
});

test("E14.11: malformed linked mission response rows reject scan", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [eventRow("e1", "m1")];
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    if (path.startsWith("afe_agent_missions?id=in.")) return [{ id: "m1", status: "queued", updated_at: "2026-11-30T18:00:00.000Z" }];
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError
      && /linked_missions offset 0: invalid_row_shape/.test(error.message),
  );
});

test("E14.11: fetch errors are wrapped without leaking upstream details", async () => {
  const sensitive = "authorization=Bearer-private-token https://internal.example/private";
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) throw new Error(sensitive);
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError
      && /events offset 0: fetch_failed/.test(error.message)
      && !error.message.includes("Bearer-private-token")
      && !error.message.includes("internal.example"),
  );
});

test("E14.11: valid rows and empty linked lookups remain accepted", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [eventRow("e1", "m1")];
    if (path.startsWith("afe_agent_missions?failure_code")) return [missionRow("m2")];
    if (path.startsWith("afe_agent_missions?id=in.")) return [];
    throw new Error("unexpected query");
  };
  const evidence = await fetchBoundedLeaseRecoveryEvidence(fetcher);
  assert.equal(evidence.events.length, 1);
  assert.deepEqual(evidence.missions.map((mission) => mission.id), ["m2"]);
  assert.equal(evidence.eventsLimitReached, false);
  assert.equal(evidence.missionsLimitReached, false);
});
