import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { detectStaleCooWorkerHeartbeat } from "../src/coo-worker-heartbeat.js";

const NOW = Date.parse("2026-11-30T14:00:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const tick = (minutesAgo: number, status = "running", environment = "preview") => ({ worker_key: "agent-worker-cron", environment, status, heartbeat_at: at(minutesAgo) });

test("active worker heartbeat fresh under three minutes is ignored", () => {
  assert.equal(detectStaleCooWorkerHeartbeat([tick(2)], NOW), null);
});

test("active worker heartbeat stale at three minutes is warning", () => {
  const r = detectStaleCooWorkerHeartbeat([tick(3)], NOW);
  assert.equal(r?.severity, "warning");
  assert.equal(r?.staleMinutes, 3);
});

test("active worker heartbeat stale ten minutes is critical", () => {
  const r = detectStaleCooWorkerHeartbeat([tick(10)], NOW);
  assert.equal(r?.severity, "critical");
});

test("idle, completed, retry scheduled and failed ticks do not imply stuck worker", () => {
  for (const status of ["idle", "awaiting_validation", "paused", "retry_scheduled", "failed"]) assert.equal(detectStaleCooWorkerHeartbeat([tick(90, status)], NOW), null);
});

test("no tick or invalid heartbeat is unknown, not an alert", () => {
  assert.equal(detectStaleCooWorkerHeartbeat([], NOW), null);
  assert.equal(detectStaleCooWorkerHeartbeat([{ ...tick(20), heartbeat_at: "bad" }], NOW), null);
});

test("only preview and development worker keys are considered", () => {
  assert.equal(detectStaleCooWorkerHeartbeat([tick(20, "running", "production")], NOW, { environment: "production" }), null);
  assert.equal(detectStaleCooWorkerHeartbeat([tick(20)], NOW, { workerKey: "different-worker" }), null);
});

test("fresh concurrent running tick does not mask an older stale tick", () => {
  const r = detectStaleCooWorkerHeartbeat([tick(15), tick(1)], NOW);
  assert.equal(r?.severity, "critical");
  assert.equal(r?.staleMinutes, 15);
});

test("malformed heartbeat is ignored without masking a valid stale running tick", () => {
  const r = detectStaleCooWorkerHeartbeat([{ ...tick(20), heartbeat_at: "bad" }, tick(11)], NOW);
  assert.equal(r?.severity, "critical");
  assert.equal(r?.staleMinutes, 11);
});

test("stale tick selection is deterministic and chooses the oldest valid running heartbeat", () => {
  const r = detectStaleCooWorkerHeartbeat([tick(5), tick(15), tick(10)], NOW);
  assert.equal(r?.severity, "critical");
  assert.equal(r?.staleMinutes, 15);
});

test("worker heartbeat alert is wired into COO alert lifecycle", async () => {
  const source = await readFile(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(source, /detectStaleCooWorkerHeartbeat\(workerTicks,\s*now/);
  assert.match(source, /type:\s*"worker_heartbeat_stale"/);
  assert.match(source, /alert\.alert_type\s*===\s*"worker_heartbeat_stale"/);
  assert.match(source, /condition_cleared_pending_verification/);
  assert.match(source, /found\[0\]\.severity !== alert\.severity/);
});
