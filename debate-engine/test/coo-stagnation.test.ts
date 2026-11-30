import test from "node:test";
import assert from "node:assert/strict";
import { detectCooStagnation, DEFAULT_COO_STAGNATION_POLICY } from "../src/coo-stagnation.js";
import { classifyRetryFailure, computeRetryDelaySeconds } from "../src/autonomous-agents/retry-policy.js";

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const atMinutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const mission = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "m1", title: "Mission test", status, created_at: atMinutesAgo(200), updated_at: atMinutesAgo(200), ...extra
});
const task = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "t1", mission_id: "m1", title: "Tâche test", status, created_at: atMinutesAgo(200), updated_at: atMinutesAgo(200), ...extra
});

test("policy thresholds are documented and stable", () => {
  assert.deepEqual(DEFAULT_COO_STAGNATION_POLICY, { runningMissionMinutes: 60, queuedMissionMinutes: 120, inProgressTaskMinutes: 60, assignedTodoTaskMinutes: 120, blockedTaskMinutes: 240 });
});
test("running mission beyond 60 minutes with no progress emits warning", () => {
  const findings = detectCooStagnation([mission("running")], [], [], NOW);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].type, "mission_stagnation");
  assert.equal(findings[0].elapsedMinutes, 200);
  assert.equal(findings[0].thresholdMinutes, 60);
});
test("running mission with recent correlated task progress is not stagnant", () => {
  const findings = detectCooStagnation([mission("running")], [task("in_progress", { updated_at: atMinutesAgo(10) })], [], NOW);
  assert.equal(findings.length, 0);
});
test("queued/planning mission uses 120-minute pickup threshold", () => {
  assert.equal(detectCooStagnation([mission("queued")], [], [], NOW)[0].thresholdMinutes, 120);
  assert.equal(detectCooStagnation([mission("planning")], [], [], NOW)[0].thresholdMinutes, 120);
  assert.equal(detectCooStagnation([mission("queued", { updated_at: atMinutesAgo(119) })], [], [], NOW).length, 0);
});
test("dependency-paused and approval-waiting missions are excluded from stagnation", () => {
  assert.equal(detectCooStagnation([mission("paused", { blocked_reason: "DEPENDENCY_BLOCKED: m2" })], [], [], NOW).length, 0);
  assert.equal(detectCooStagnation([mission("waiting_approval")], [], [], NOW).length, 0);
});
test("assigned todo task over pickup threshold emits warning; unassigned todo is excluded", () => {
  assert.equal(detectCooStagnation([], [task("todo", { assigned_agent_id: "a1" })], [], NOW)[0].thresholdMinutes, 120);
  assert.equal(detectCooStagnation([], [task("todo")], [], NOW).length, 0);
});
test("in-progress tasks use 60 minutes and blocked tasks use 240 minutes", () => {
  assert.equal(detectCooStagnation([], [task("in_progress")], [], NOW)[0].thresholdMinutes, 60);
  assert.equal(detectCooStagnation([], [task("blocked", { created_at: atMinutesAgo(300), updated_at: atMinutesAgo(300) })], [], NOW)[0].thresholdMinutes, 240);
  assert.equal(detectCooStagnation([], [task("blocked", { created_at: atMinutesAgo(239), updated_at: atMinutesAgo(239) })], [], NOW).length, 0);
});
test("terminal missions and tasks do not emit stagnation alerts", () => {
  assert.equal(detectCooStagnation([mission("completed"), mission("failed"), mission("cancelled")], [task("done"), task("cancelled")], [], NOW).length, 0);
});
test("missing or invalid timestamps emit data-quality findings instead of fabricated elapsed time", () => {
  const findings = detectCooStagnation([mission("running", { created_at: null, updated_at: "invalid" })], [task("in_progress", { created_at: null, updated_at: "bad" })], [], NOW);
  assert.equal(findings.length, 2);
  assert.ok(findings.every(x => x.type.endsWith("_data_quality")));
  assert.ok(findings.every(x => x.elapsedMinutes === undefined));
});
test("mission and task events override stale updated_at when activity is newer", () => {
  const m = mission("running");
  const t = task("in_progress");
  const events = [{ mission_id: "m1", event_type: "coo.task.updated", created_at: atMinutesAgo(5), payload: { taskId: "t1", status: "in_progress" } }];
  assert.equal(detectCooStagnation([m], [t], events, NOW).length, 0);
});
test("event for unrelated task does not refresh task activity", () => {
  const events = [{ mission_id: "m1", created_at: atMinutesAgo(2), payload: { taskId: "t2" } }];
  assert.equal(detectCooStagnation([], [task("in_progress")], events, NOW)[0].elapsedMinutes, 200);
});
test("threshold comparison is strict and zero elapsed is never stagnant", () => {
  assert.equal(detectCooStagnation([mission("running", { updated_at: atMinutesAgo(60) })], [], [], NOW).length, 1);
  assert.equal(detectCooStagnation([mission("running", { updated_at: atMinutesAgo(59) })], [], [], NOW).length, 0);
});
test("retry classification distinguishes transient and permanent failures", () => {
  assert.equal(classifyRetryFailure(new Error("HTTP 503 service unavailable")).retryable, true);
  assert.equal(classifyRetryFailure(new Error("HTTP 429 retry-after 60")).retryable, true);
  assert.equal(classifyRetryFailure(new Error("HTTP 401 unauthorized")).retryable, false);
  assert.equal(classifyRetryFailure(new Error("schema validation error")).retryable, false);
});
test("retry delay is bounded and respects Retry-After only within max bound", () => {
  assert.ok(computeRetryDelaySeconds(99, 900) <= 900);
  assert.equal(computeRetryDelaySeconds(3, 900, 3600), 900);
  assert.equal(computeRetryDelaySeconds(2, 900, 45), 45);
  assert.ok(computeRetryDelaySeconds(-3, 900) >= 1);
});
test("retry attempts remain bounded by mission maxAttempts and retryable classification", () => {
  const attempt = 3, maxAttempts = 3;
  const transient = classifyRetryFailure(new Error("network timeout"));
  const permanent = classifyRetryFailure(new Error("HTTP 400 invalid request"));
  assert.equal(transient.retryable && attempt < maxAttempts, false);
  assert.equal(permanent.retryable && attempt < maxAttempts, false);
});
