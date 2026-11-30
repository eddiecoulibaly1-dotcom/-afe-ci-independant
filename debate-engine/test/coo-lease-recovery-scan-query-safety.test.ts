import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fetchBoundedLeaseRecoveryEvidence, LeaseRecoveryScanError } from "../src/autonomous-agents/coo-lease-recovery-scan.js";

const eventRow = (missionId: string, workspaceId = "workspace-test", id: string | number = "e1") => ({
  id,
  workspace_id: workspaceId,
  mission_id: missionId,
  event_type: "mission.lease_expired_retry_scheduled",
  payload: {},
  created_at: "2026-11-30T18:00:00.000Z",
});
const missionRow = (id: string, workspaceId = "workspace-test") => ({
  id,
  workspace_id: workspaceId,
  status: "queued",
  attempt_count: 1,
  max_attempts: 3,
  failure_code: "WORKER_LEASE_EXPIRED",
  run_after: "2026-11-30T18:01:00.000Z",
  updated_at: "2026-11-30T18:00:00.000Z",
});

test("E14.12: event mission IDs with query syntax are rejected before linked lookup", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [eventRow("m1),status.eq.running")];
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    if (path.startsWith("afe_agent_missions?id=in.")) throw new Error("unsafe query must not be constructed");
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError && /events offset 0: invalid_row_shape/.test(error.message),
  );
});

test("E14.12: malformed workspace IDs are rejected", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [eventRow("m1", "w?select=*")];
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError && /events offset 0: invalid_row_shape/.test(error.message),
  );
});

test("E14.12: linked mission IDs with query syntax are rejected", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [eventRow("m1")];
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    if (path.startsWith("afe_agent_missions?id=in.")) return [missionRow("m1),workspace_id.eq.other")];
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError && /linked_missions offset 0: invalid_row_shape/.test(error.message),
  );
});

test("E14.12: unsafe numeric event IDs fail closed instead of being rounded", async () => {
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [eventRow("m1", "workspace-test", Number.MAX_SAFE_INTEGER + 1)];
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    throw new Error("unexpected query");
  };
  await assert.rejects(
    fetchBoundedLeaseRecoveryEvidence(fetcher),
    (error: unknown) => error instanceof LeaseRecoveryScanError && /events offset 0: invalid_row_shape/.test(error.message),
  );
});

test("E14.12: safe identifiers produce only bounded linked-mission filters", async () => {
  const linkedPaths: string[] = [];
  const fetcher = async (path: string): Promise<unknown> => {
    if (path.startsWith("afe_agent_events")) return [eventRow("m1"), eventRow("m2")];
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    if (path.startsWith("afe_agent_missions?id=in.")) { linkedPaths.push(path); return [missionRow("m1"), missionRow("m2")]; }
    throw new Error("unexpected query");
  };
  const evidence = await fetchBoundedLeaseRecoveryEvidence(fetcher, { pageSize: 10, maxPages: 2 });
  assert.equal(linkedPaths.length, 1);
  assert.ok(linkedPaths[0].includes("id=in.(m1,m2)"));
  assert.equal(linkedPaths[0], "afe_agent_missions?id=in.(m1,m2)&select=id,workspace_id,status,attempt_count,max_attempts,failure_code,run_after,updated_at&limit=10");
  assert.equal(evidence.missions.length, 2);
});

test("E14.12: CI concurrency group uses the GitHub ref expression without a literal escape", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/coo-e14-02-postgres-integration.yml", import.meta.url), "utf8");
  assert.match(workflow, /group:\s*coo-e14-02-postgres-\$\{\{\s*github\.ref\s*\}\}/);
  assert.doesNotMatch(workflow, /group:\s*coo-e14-02-postgres-\\\$\{\{/);
});
