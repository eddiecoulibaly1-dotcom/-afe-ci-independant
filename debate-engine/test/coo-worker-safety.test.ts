import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isCooWorkerExecutionAllowed } from "../src/coo-worker-safety.js";

test("Production scheduled worker remains allowed", () => {
  assert.equal(isCooWorkerExecutionAllowed("production", undefined), true);
  assert.equal(isCooWorkerExecutionAllowed("production", "false"), true);
});

test("Preview is blocked by default and requires explicit isolated DB confirmation", () => {
  assert.equal(isCooWorkerExecutionAllowed("preview", undefined), false);
  assert.equal(isCooWorkerExecutionAllowed("preview", "false"), false);
  assert.equal(isCooWorkerExecutionAllowed("preview", "true"), true);
  assert.equal(isCooWorkerExecutionAllowed("preview", " TRUE "), true);
  assert.equal(isCooWorkerExecutionAllowed("preview", "1"), false);
});

test("Development and unknown environments also fail closed without isolation confirmation", () => {
  assert.equal(isCooWorkerExecutionAllowed("development", undefined), false);
  assert.equal(isCooWorkerExecutionAllowed("unknown", undefined), false);
  assert.equal(isCooWorkerExecutionAllowed(undefined, undefined), false);
  assert.equal(isCooWorkerExecutionAllowed("development", "true"), true);
});

test("global and workspace worker entrypoints gate execution before database RPCs", async () => {
  const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  const platform = await readFile(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  const server = await readFile(new URL("../src/server.ts", import.meta.url), "utf8");
  const dependencyEngine = await readFile(new URL("../src/coo-dependency-engine.ts", import.meta.url), "utf8");
  const globalStart = worker.indexOf("export async function handleAgentWorker");
  const globalGuard = worker.indexOf("isCooWorkerExecutionAllowed", globalStart);
  const globalReaper = worker.indexOf("reap_expired_afe_agent_mission_leases", globalStart);
  assert.ok(globalStart >= 0 && globalGuard > globalStart && globalGuard < globalReaper);
  assert.match(worker, /PREVIEW_DATABASE_ISOLATION_REQUIRED/);
  const workspaceStart = worker.indexOf("export async function runAgentWorkerForWorkspace");
  const workspaceGuard = worker.indexOf("isCooWorkerExecutionAllowed", workspaceStart);
  const workspaceReaper = worker.indexOf("reap_expired_afe_agent_mission_leases", workspaceStart);
  assert.ok(workspaceStart >= 0 && workspaceGuard > workspaceStart && workspaceGuard < workspaceReaper);
  assert.match(platform, /export function cooWorkerExecutionAllowed\(\)/);
  assert.match(platform, /missions:\s*data\.missions,\s*workerExecutionAllowed:\s*cooWorkerExecutionAllowed\(\)/);
  assert.match(platform, /manualRecoveryAllowed:\s*cooWorkerExecutionAllowed\(\)/);
  assert.match(platform, /m\.workerExecutionAllowed&&missions\.some/);
  assert.match(platform, /Exécution désactivée : l’isolation DB Preview n’est pas confirmée/);
  const executeStart = platform.indexOf('resource === "execute-next"');
  const executeGate = platform.indexOf("cooWorkerExecutionAllowed()", executeStart);
  const executeWorker = platform.indexOf("runAgentWorkerForWorkspace(workspaceId)", executeStart);
  assert.ok(executeStart >= 0 && executeGate > executeStart && executeGate < executeWorker);
  const recoverStart = platform.indexOf('p[6] === "recover"');
  const recoverGate = platform.indexOf("cooWorkerExecutionAllowed()", recoverStart);
  const recoverRpc = platform.indexOf("reap_expired_afe_agent_mission_leases", recoverStart);
  assert.ok(recoverStart >= 0 && recoverGate > recoverStart && recoverGate < recoverRpc);
  assert.match(server, /workerExecutionAllowed:\s*cooWorkerExecutionAllowed\(\)/);
  const reportStart = platform.indexOf("export async function handleCooReportWorker");
  const reportGate = platform.indexOf("if (!cooWorkerExecutionAllowed())", reportStart);
  const reportDb = platform.indexOf('afe_coo_settings?daily_report_enabled=eq.true', reportStart);
  assert.ok(reportStart >= 0 && reportGate > reportStart && reportGate < reportDb);
  assert.match(platform, /PREVIEW_DATABASE_ISOLATION_REQUIRED/);
  const dependencyStart = dependencyEngine.indexOf("export async function handleCooDependencyWorker");
  const dependencyGate = dependencyEngine.indexOf("isCooWorkerExecutionAllowed", dependencyStart);
  const dependencyDb = dependencyEngine.indexOf("afe_coo_escalation_policies?enabled=eq.true", dependencyStart);
  assert.ok(dependencyStart >= 0 && dependencyGate > dependencyStart && dependencyGate < dependencyDb);
  assert.match(dependencyEngine, /PREVIEW_DATABASE_ISOLATION_REQUIRED/);
});


test("every configured COO cron worker is covered by the isolation contract", async () => {
  const config = JSON.parse(await readFile(new URL("../../vercel.json", import.meta.url), "utf8")) as { crons?: Array<{ path: string }> };
  const paths = (config.crons ?? []).map(cron => cron.path).sort();
  assert.deepEqual(paths, ["/internal/agent-worker", "/internal/coo-dependency-worker", "/internal/coo-report-worker"].sort());
});
