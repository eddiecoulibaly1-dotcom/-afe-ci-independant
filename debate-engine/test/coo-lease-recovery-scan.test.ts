import test from "node:test";
import assert from "node:assert/strict";
import { fetchBoundedLeaseRecoveryEvidence } from "../src/autonomous-agents/coo-lease-recovery-scan.js";

const eventRow = (id: string, missionId: string) => ({ id, workspace_id: "w", mission_id: missionId, event_type: "mission.lease_expired_retry_scheduled", payload: {}, created_at: "2026-11-30T18:00:00.000Z" });
const missionRow = (id: string) => ({ id, workspace_id: "w", status: "queued", attempt_count: 1, max_attempts: 3, failure_code: "WORKER_LEASE_EXPIRED", run_after: "2026-11-30T18:01:00.000Z", updated_at: "2026-11-30T18:00:00.000Z" });

test("E14.08: scan paginates both recovery events and recently lease-expired missions until a short page", async () => {
  const calls: string[] = [];
  const fetcher = async (path: string) => {
    calls.push(path);
    if (path.startsWith("afe_agent_events")) {
      const offset = Number(new URLSearchParams(path.split("?")[1]).get("offset"));
      return offset === 0 ? [eventRow("e1", "m1"), eventRow("e2", "m2")] : [eventRow("e3", "m3")];
    }
    if (path.startsWith("afe_agent_missions?failure_code")) {
      const offset = Number(new URLSearchParams(path.split("?")[1]).get("offset"));
      return offset === 0 ? [missionRow("m1"), missionRow("m2")] : [];
    }
    if (path.startsWith("afe_agent_missions?id=in.")) return [missionRow("m1"), missionRow("m2"), missionRow("m3")].filter((m) => path.includes(m.id));
    throw new Error("Unexpected GET path " + path);
  };
  const scan = await fetchBoundedLeaseRecoveryEvidence(fetcher, { now: Date.parse("2026-11-30T18:00:00Z"), pageSize: 2, maxPages: 3 });
  assert.equal(scan.events.length, 3);
  assert.equal(scan.missions.length, 3);
  assert.equal(scan.eventsLimitReached, false);
  assert.equal(scan.missionsLimitReached, false);
  assert.ok(calls.some((path) => path.includes("offset=2")));
});

test("E14.08: hard page caps are respected and truncation is explicit", async () => {
  let eventPages = 0;
  let missionPages = 0;
  const fetcher = async (path: string) => {
    if (path.startsWith("afe_agent_events")) { eventPages++; return [eventRow("e" + eventPages, "m" + eventPages), eventRow("e" + eventPages + "b", "m" + eventPages + "b")]; }
    if (path.startsWith("afe_agent_missions?failure_code")) { missionPages++; return [missionRow("r" + missionPages), missionRow("r" + missionPages + "b")]; }
    if (path.startsWith("afe_agent_missions?id=in.")) return [];
    throw new Error("Unexpected GET path " + path);
  };
  const scan = await fetchBoundedLeaseRecoveryEvidence(fetcher, { pageSize: 2, maxPages: 2 });
  assert.equal(eventPages, 2);
  assert.equal(missionPages, 2);
  assert.equal(scan.eventsLimitReached, true);
  assert.equal(scan.missionsLimitReached, true);
});

test("E14.08: linked mission reads are deduplicated and chunked by the bounded page size", async () => {
  const linkedPaths: string[] = [];
  const fetcher = async (path: string) => {
    if (path.startsWith("afe_agent_events")) return [eventRow("e1", "m1"), eventRow("e2", "m2"), eventRow("e3", "m1"), eventRow("e4", "m3"), eventRow("e5", "m4")];
    if (path.startsWith("afe_agent_missions?failure_code")) return [];
    if (path.startsWith("afe_agent_missions?id=in.")) { linkedPaths.push(path); return []; }
    throw new Error("Unexpected GET path " + path);
  };
  await fetchBoundedLeaseRecoveryEvidence(fetcher, { pageSize: 2, maxPages: 3 });
  assert.equal(linkedPaths.length, 2);
  assert.ok(linkedPaths.every((path) => path.includes("&limit=2")));
  assert.ok(linkedPaths[0].includes("m1,m2"));
  assert.ok(linkedPaths[1].includes("m3,m4"));
});

test("E14.08: page size and page count stay inside configured hard bounds", async () => {
  const calls: string[] = [];
  const fetcher = async (path: string) => { calls.push(path); return []; };
  const scan = await fetchBoundedLeaseRecoveryEvidence(fetcher, { pageSize: 1000, maxPages: 50 });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((path) => path.includes("limit=100")));
  assert.equal(scan.eventsLimitReached, false);
  assert.equal(scan.missionsLimitReached, false);
});

test("E14.08: failed evidence fetch rejects the scan instead of silently reporting clean", async () => {
  await assert.rejects(
    () => fetchBoundedLeaseRecoveryEvidence(async () => { throw new Error("read failed"); }),
    /COO recovery evidence scan events offset 0: fetch_failed/,
  );
});

test("E14.08: fetch helper builds read-only GET query paths and no mutation verbs", async () => {
  const calls: string[] = [];
  await fetchBoundedLeaseRecoveryEvidence(async (path) => { calls.push(path); return []; }, { pageSize: 1, maxPages: 1 });
  assert.ok(calls.every((path) => path.startsWith("afe_agent_events?") || path.startsWith("afe_agent_missions?")));
  assert.ok(calls.every((path) => !/method=|rpc\/|PATCH|POST|DELETE/i.test(path)));
});
