import test from "node:test";
import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleCooDependencyRequest } from "../src/coo-dependency-engine.js";
import { readFile } from "node:fs/promises";
import {
  dependencyNodeKey, escalationLevel, isEscalationIncrease, validateProposedRelation
} from "../src/coo-dependency-logic.js";

const migrationUrl = new URL("../supabase/migrations/20261109150000_coo_dependency_intelligence_p1.sql", import.meta.url);
const guardMigrationUrl = new URL("../supabase/migrations/20261109153000_coo_dependency_execution_guard_and_auto_analysis.sql", import.meta.url);
const refinementMigrationUrl = new URL("../supabase/migrations/20261109160000_coo_dependency_guard_refinements.sql", import.meta.url);
const auditMigrationUrl = new URL("../supabase/migrations/20261109163000_coo_dependency_audit_immutability.sql", import.meta.url);
const auditOrderingMigrationUrl = new URL("../supabase/migrations/20261109164000_coo_dependency_audit_ordering.sql", import.meta.url);
const atomicAuditMigrationUrl = new URL("../supabase/migrations/20261109162231_coo_dependency_atomic_audit_and_truncate_guard.sql", import.meta.url);
const engineUrl = new URL("../src/coo-dependency-engine.ts", import.meta.url);
const cooUrl = new URL("../src/coo-platform.ts", import.meta.url);
const vercelUrl = new URL("../vercel.json", import.meta.url);

const thresholds = {
  warning_after_minutes: 60,
  director_after_minutes: 180,
  dg_after_minutes: 360,
  critical_after_minutes: 720,
  pending_review_after_minutes: 120
};

test("dependency node keys are typed and cannot be empty", () => {
  assert.equal(dependencyNodeKey("task", "abc"), "task:abc");
  assert.throws(() => dependencyNodeKey("task", ""), /invalide/);
});

test("hard prerequisites cannot be attached to a department-only node", () => {
  assert.throws(
    () => validateProposedRelation("task", "t1", "department", "d1", "hard_prerequisite"),
    /prérequis technique dur/
  );
  assert.doesNotThrow(
    () => validateProposedRelation("task", "t1", "department", "d1", "input_reference")
  );
  assert.throws(
    () => validateProposedRelation("mission", "m1", "mission", "m1", "hard_prerequisite"),
    /lui-même/
  );
});

test("escalation levels progress through configurable thresholds", () => {
  assert.equal(escalationLevel(30, thresholds), "none");
  assert.equal(escalationLevel(60, thresholds), "warning");
  assert.equal(escalationLevel(180, thresholds), "director");
  assert.equal(escalationLevel(360, thresholds), "dg");
  assert.equal(escalationLevel(720, thresholds), "critical");
  assert.equal(escalationLevel(119, thresholds, true), "none");
  assert.equal(escalationLevel(120, thresholds, true), "dg");
  assert.equal(isEscalationIncrease("warning", "director"), true);
  assert.equal(isEscalationIncrease("dg", "warning"), false);
});

test("dependency migration creates workspace-scoped deliverables, graph, DG review and escalation tables", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /afe_coo_deliverables/);
  assert.match(sql, /afe_coo_dependency_edges/);
  assert.match(sql, /pending_dg/);
  assert.match(sql, /guard_afe_coo_dependency_edge/);
  assert.match(sql, /COO dependency cycle detected/);
  assert.match(sql, /capture_afe_coo_mission_deliverables/);
  assert.match(sql, /afe_coo_escalation_policies/);
  assert.match(sql, /afe_coo_escalations/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.%I FROM PUBLIC, anon, authenticated/);
});

test("execution gates prevent direct task or mission status changes from bypassing active hard dependencies", async () => {
  const sql = await readFile(guardMigrationUrl, "utf8");
  assert.match(sql, /guard_afe_coo_task_dependency_execution/);
  assert.match(sql, /guard_afe_coo_mission_dependency_execution/);
  assert.match(sql, /dependency_analysis_status/);
  assert.match(sql, /COO_DEPENDENCY_BLOCKED:/);
});

test("task deliverables are uniquely versioned per task and same-mission hard edges cannot deadlock batch execution", async () => {
  const sql = await readFile(refinementMigrationUrl, "utf8");
  assert.match(sql, /task-output-' \|\| v_task_id::text/);
  assert.match(sql, /Hard task dependencies inside the same mission are not supported/);
});

test("dependency decisions and deliverable versions are immutable and auditable", async () => {
  const sql = await readFile(auditMigrationUrl, "utf8");
  const ordering = await readFile(auditOrderingMigrationUrl, "utf8");
  assert.match(sql, /COO dependency audit events are append-only/);
  assert.match(sql, /guard_afe_coo_deliverable_version_immutability/);
  assert.match(sql, /guard_afe_coo_dependency_proposal_immutability/);
  assert.match(sql, /log_afe_coo_dependency_status_change/);
  assert.match(ordering, /pg_trigger_depth\(\) > 1/);
  assert.match(ordering, /BEFORE UPDATE OF status/);
});

test("proposal and DG deliverable decisions are audited transactionally and audit truncation is revoked", async () => {
  const sql = await readFile(atomicAuditMigrationUrl, "utf8");
  assert.match(sql, /AFTER INSERT ON public\.afe_coo_dependency_edges/);
  assert.match(sql, /dependency\.proposed/);
  assert.match(sql, /AFTER UPDATE OF status ON public\.afe_coo_deliverables/);
  assert.match(sql, /deliverable\.accepted_by_dg/);
  assert.match(sql, /REVOKE TRUNCATE ON TABLE public\.afe_coo_dependency_events FROM service_role/);
});

test("COO analysis counters exclude terminal tasks and analysis runs are bounded for resumable batches", async () => {
  const source = await readFile(engineUrl, "utf8");
  const platform = await readFile(cooUrl, "utf8");
  assert.match(source, /!\["done","cancelled"\]\.includes\(x\.status\) && x\.dependency_analysis_status === "pending"/);
  assert.match(source, /analysisQueue:/);
  assert.match(source, /dependency_analysis_status,dependency_analysis_at/);
  assert.match(source, /\)\.slice\(0, 5\) : \[\]/);
  assert.match(platform, /const batchSize=5/);
  assert.match(platform, /Les lots terminés sont conservés/);
});

test("dependency API keeps proposals pending DG approval and acceptance is explicit", async () => {
  const source = await readFile(engineUrl, "utf8");
  assert.match(source, /status: "pending_dg"/);
  assert.match(source, /requireRole\(workspaceId, user, "owner"\)/);
  assert.match(source, /decision === "approve" \? "active" : "rejected"/);
  assert.match(source, /status: "accepted"/);
  assert.match(source, /handleCooDependencyWorker/);
  assert.match(source, /analyzeDependencies\(workspaceId, \{ id: workspace\.owner_id \} as AuthUser/);
});

test("COO console exposes the dependency and deliverables governance center", async () => {
  const source = await readFile(cooUrl, "utf8");
  assert.match(source, /data-tab="dependencies">Dépendances & livrables/);
  assert.match(source, /async function renderDependencies\(\)/);
  assert.match(source, /Ordre de travail calculé par le COO/);
  assert.match(source, /executionStages/);
  assert.match(source, /Analyser les tâches ouvertes/);
  assert.match(source, /Approuver et activer/);
  assert.match(source, /Accepter le livrable/);
});

test("dependency escalation worker is scheduled every five minutes", async () => {
  const config = JSON.parse(await readFile(vercelUrl, "utf8"));
  assert.ok(config.crons.some((cron: any) => cron.path === "/internal/coo-dependency-worker" && cron.schedule === "*/5 * * * *"));
});

test("E14.67: dependency-engine membership roles use the fail-closed workspace owner resolver", async () => {
  const source = await readFile(engineUrl, "utf8");
  assert.match(source, /resolveCooWorkspaceRole\(workspace\.owner_id, user\.id, rows\[0\]\?\.role\)/);
  assert.doesNotMatch(source, /const role = rows\[0\]\?\.role as Role/);
});


async function withForgedDependencyWorkspace(run: (paths: string[]) => Promise<void>) {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.SUPABASE_URL;
  const previousSecret = process.env.SUPABASE_SECRET_KEY;
  const paths: string[] = [];
  process.env.SUPABASE_URL = "https://supabase.example.test";
  process.env.SUPABASE_SECRET_KEY = "test-only-secret";
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    paths.push(url.pathname + url.search);
    if (url.pathname.endsWith("/debate_workspaces")) {
      return new Response(JSON.stringify([{ id: "ws-1", owner_id: "owner-1" }]), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
    if (url.pathname.endsWith("/debate_workspace_members")) {
      return new Response(JSON.stringify([{ role: "owner" }]), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
    throw new Error("Unexpected database request: " + url.pathname + url.search);
  }) as typeof fetch;
  try {
    await run(paths);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = previousSecret;
  }
}

test("E14.67: forged dependency-engine Owner cannot approve a dependency or read dependency records", async () => {
  await withForgedDependencyWorkspace(async (paths) => {
    const route = "/team/api/workspaces/ws-1/coo/dependencies/edge-1/decision";
    const req = {
      method: "POST",
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(JSON.stringify({ decision: "approve" }));
      }
    } as unknown as IncomingMessage;
    const state: { status?: number; body?: string } = {};
    const response = {
      writeHead(status: number) { state.status = status; return response; },
      end(body?: string) { state.body = body; return response; }
    } as unknown as ServerResponse;

    const handled = await handleCooDependencyRequest(req, response, route, { id: "member-1" });

    assert.equal(handled, true);
    assert.equal(state.status, 403);
    assert.deepEqual(paths.map((path) => path.split("?")[0]), [
      "/rest/v1/debate_workspaces",
      "/rest/v1/debate_workspace_members"
    ]);
    assert.equal(paths.some((path) => path.includes("/afe_coo_dependency_edges")), false,
      "forged Owner must be rejected before a dependency decision can read or mutate an edge");
  });
});
