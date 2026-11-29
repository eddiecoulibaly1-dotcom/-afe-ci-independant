import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const platformUrl = new URL("../src/coo-platform.ts", import.meta.url);

test("COO reconciliation endpoint is workspace-scoped, read-only and bounded", async () => {
  const source = await readFile(platformUrl, "utf8");
  assert.match(source, /resource === "reconciliation" && p\.length === 6/);
  assert.match(source, /method !== "GET".*405/);
  assert.match(source, /await requireAccess\(workspaceId, user\)/);
  assert.match(source, /afe_coo_runs\?workspace_id=eq\./);
  assert.match(source, /afe_agent_missions\?workspace_id=eq\./);
  assert.match(source, /afe_operational_tasks\?workspace_id=eq\./);
  assert.match(source, /afe_agent_events\?workspace_id=eq\./);
  assert.match(source, /mission\.lease_expired_retry_scheduled/);
  assert.match(source, /mission\.lease_expired_failed/);
  assert.match(source, /mission\.lease_acquired/);
  assert.match(source, /mission\.lease_replaced/);
  assert.match(source, /mission\.lease_renewed/);
  assert.match(source, /mission\.lease_released/);
  assert.match(source, /mission\.lease_state_changed/);
  assert.match(source, /mission\.claimed/);
  assert.match(source, /lease_token,lease_expires_at/);
  assert.match(source, /Math\.max\(7, Math\.min\(180/);
  assert.match(source, /buildCooRunReconciliation\(/);
  assert.match(source, /function renderReconciliationPanel\(/);
  assert.ok(source.includes("renderOverview(d,reconciliation.report,reconciliation.error"));
});

test("GET reconciliation returns workspace-scoped findings and does not mutate", async () => {
  const { handleCooRequest } = await import("../src/coo-platform.js");
  const oldFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_URL = "https://test-project.invalid";
  process.env.SUPABASE_SECRET_KEY = "test-only-secret";
  const run = { id: "run-api", status: "dispatched", missions_created: 1, created_at: new Date().toISOString(), plan: { dispatched: [{ missionId: "mission-api", taskCount: 1 }] } };
  const leaseToken = "private-lease-token-fixture";
  const mission = { id: "mission-api", status: "completed", created_at: new Date().toISOString(), input_context: { cooRunId: "run-api" }, attempt_count: 1, max_attempts: 3, lease_token: leaseToken, lease_expires_at: null, run_after: null, updated_at: new Date().toISOString(), result: { task_results: [{ taskId: "task-api", status: "done", progressPercent: 100, deliverable: "Livrable concret, long et suffisamment vérifiable." }] } };
  const task = { id: "task-api", mission_id: "mission-api", status: "done", progress_percent: 100 };
  const events = [
    { id: "event-reaper", mission_id: "mission-api", event_type: "mission.lease_expired_retry_scheduled", created_at: "2026-11-28T23:00:00.000Z", payload: { attempt: 1, maxAttempts: 3, recoveredStatus: "queued" } },
    { id: "event-submit", mission_id: "mission-api", event_type: "mission.deliverables.submitted", created_at: "2026-11-28T23:01:00.000Z" },
    { id: "event-review", mission_id: "mission-api", event_type: "mission.evidence.reviewed", created_at: "2026-11-28T23:02:00.000Z" }
  ];
  const queries: string[] = [];
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    queries.push(url.pathname + url.search);
    let data: unknown = [];
    if (url.pathname.endsWith("/debate_workspaces")) data = [{ id: "workspace-api", owner_id: "user-api" }];
    else if (url.pathname.endsWith("/afe_coo_runs")) data = [run];
    else if (url.pathname.endsWith("/afe_agent_missions")) data = [mission];
    else if (url.pathname.endsWith("/afe_operational_tasks")) data = [task];
    else if (url.pathname.endsWith("/afe_agent_events")) data = events;
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const response = { status: 0, body: "", writeHead(status: number) { this.status = status; }, end(body?: string) { this.body = body ?? ""; } };
  try {
    const handled = await handleCooRequest({ method: "GET", url: "/team/api/workspaces/workspace-api/coo/reconciliation?days=30" } as any, response as any, "/team/api/workspaces/workspace-api/coo/reconciliation", { id: "user-api" } as any);
    assert.equal(handled, true);
    assert.equal(response.status, 200);
    const payload = JSON.parse(response.body);
    assert.ok(payload.report.summary.findingCount >= 2);
    assert.equal(payload.report.summary.runCount, 1);
    assert.equal(payload.coverage.days, 30);
    assert.equal(queries.length, 5);
    assert.ok(queries.slice(1).every(q => q.includes("workspace_id=eq.workspace-api")));
    const missionQuery = queries.find(q => q.includes("/afe_agent_missions?")) ?? "";
    assert.match(missionQuery, /attempt_count,max_attempts,lease_token,lease_expires_at,run_after,updated_at/);
    const eventQuery = queries.find(q => q.includes("/afe_agent_events?")) ?? "";
    assert.match(eventQuery, /mission\.lease_expired_retry_scheduled/);
    assert.match(eventQuery, /mission\.lease_expired_failed/);
    assert.ok(payload.report.findings.some((finding: any) => finding.code === "COO_NON_RUNNING_LEASE_RESIDUAL"));
    assert.ok(payload.report.findings.some((finding: any) => finding.code === "COO_LEASE_FENCING_LIFECYCLE_EVENT_COVERAGE_MISSING"));
    assert.equal(response.body.includes(leaseToken), false);
    assert.ok(queries.every(q => !q.includes("Production")));
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = oldKey;
  }
});

test("reconciliation rejects writes without touching workspace data", async () => {
  const { handleCooRequest } = await import("../src/coo-platform.js");
  let fetchCalled = false;
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error("unexpected database call"); };
  const response = { status: 0, body: "", writeHead(status: number) { this.status = status; }, end(body?: string) { this.body = body ?? ""; } };
  try {
    const handled = await handleCooRequest({ method: "POST", url: "/team/api/workspaces/workspace-api/coo/reconciliation" } as any, response as any, "/team/api/workspaces/workspace-api/coo/reconciliation", { id: "user-api" } as any);
    assert.equal(handled, true);
    assert.equal(response.status, 405);
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = oldFetch;
  }
});
