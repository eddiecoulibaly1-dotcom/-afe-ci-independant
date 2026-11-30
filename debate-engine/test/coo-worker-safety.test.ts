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
  const globalStart = worker.indexOf("export async function handleAgentWorker");
  const globalGuard = worker.indexOf("isCooWorkerExecutionAllowed", globalStart);
  const globalReaper = worker.indexOf("reap_expired_afe_agent_mission_leases", globalStart);
  assert.ok(globalStart >= 0 && globalGuard > globalStart && globalGuard < globalReaper);
  assert.match(worker, /PREVIEW_DATABASE_ISOLATION_REQUIRED/);
  const workspaceStart = worker.indexOf("export async function runAgentWorkerForWorkspace");
  const workspaceGuard = worker.indexOf("isCooWorkerExecutionAllowed", workspaceStart);
  const workspaceReaper = worker.indexOf("reap_expired_afe_agent_mission_leases", workspaceStart);
  assert.ok(workspaceStart >= 0 && workspaceGuard > workspaceStart && workspaceGuard < workspaceReaper);
  assert.match(platform, /workerExecutionAllowed:\s*cooWorkerExecutionAllowed\(\)/);
  assert.match(server, /workerExecutionAllowed:\s*cooWorkerExecutionAllowed\(\)/);
});
