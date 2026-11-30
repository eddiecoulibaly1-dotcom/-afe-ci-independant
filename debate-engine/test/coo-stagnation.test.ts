import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { detectCooStagnation } from "../src/coo-stagnation.js";

const NOW = Date.parse("2026-11-30T14:00:00Z");
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

test("queued mission not yet due or within threshold is ignored", () => {
  assert.deepEqual(detectCooStagnation([{ id: "m1", status: "queued", run_after: iso(-5) }], [], { now: NOW }).missionFindings, []);
  assert.deepEqual(detectCooStagnation([{ id: "m2", status: "queued", run_after: iso(10) }], [], { now: NOW }).missionFindings, []);
});

test("eligible queued mission is alerted after 15 minutes past run_after", () => {
  const r = detectCooStagnation([{ id: "m1", title: "Queued", status: "queued", run_after: iso(16) }], [], { now: NOW });
  assert.equal(r.missionFindings[0].reasonCode, "queued_not_claimed");
  assert.equal(r.missionFindings[0].severity, "warning");
  assert.equal(r.missionFindings[0].staleMinutes, 16);
});

test("queued mission future run_after is not considered stagnant even if old", () => {
  assert.deepEqual(detectCooStagnation([{ id: "m1", status: "queued", created_at: iso(200), run_after: iso(-30) }], [], { now: NOW }).missionFindings, []);
});

test("planning mission is detected at 30 minutes and ignored below threshold", () => {
  assert.deepEqual(detectCooStagnation([{ id: "m1", status: "planning", updated_at: iso(29) }], [], { now: NOW }).missionFindings, []);
  assert.equal(detectCooStagnation([{ id: "m2", status: "planning", updated_at: iso(30) }], [], { now: NOW }).missionFindings[0].reasonCode, "planning_stalled");
});

test("running mission uses started_at rather than lease heartbeat updated_at", () => {
  const r = detectCooStagnation([{ id: "m1", status: "running", started_at: iso(50), updated_at: iso(1), lease_expires_at: iso(-2), progress_percent: 10 }], [], { now: NOW });
  assert.equal(r.missionFindings[0].reasonCode, "running_no_progress");
  assert.equal(r.missionFindings[0].severity, "warning");
  assert.match(r.missionFindings[0].title, /exécution prolongée/);
  assert.match(r.missionFindings[0].description, /fraîcheur des jalons n'est pas démontrée/);
});

test("running mission with active lease below threshold and completed progress is ignored", () => {
  assert.deepEqual(detectCooStagnation([{ id: "m1", status: "running", started_at: iso(40), lease_expires_at: iso(-2), progress_percent: 10 }], [], { now: NOW }).missionFindings, []);
  assert.deepEqual(detectCooStagnation([{ id: "m2", status: "running", started_at: iso(100), lease_expires_at: iso(-2), progress_percent: 100 }], [], { now: NOW }).missionFindings, []);
});

test("expired lease beyond grace is critical and does not duplicate running-progress finding", () => {
  const r = detectCooStagnation([{ id: "m1", status: "running", started_at: iso(90), lease_expires_at: iso(11), progress_percent: 5 }], [], { now: NOW });
  assert.equal(r.missionFindings.length, 1);
  assert.equal(r.missionFindings[0].reasonCode, "lease_expired");
  assert.equal(r.missionFindings[0].severity, "critical");
});

test("paused, dependency-blocked and waiting-approval missions are excluded", () => {
  const r = detectCooStagnation([
    { id: "m1", status: "paused", updated_at: iso(200) },
    { id: "m2", status: "queued", run_after: iso(200), blocked_reason: "DEPENDENCY_BLOCKED: prerequisite" },
    { id: "m3", status: "waiting_approval", updated_at: iso(200) }
  ], [], { now: NOW });
  assert.deepEqual(r.missionFindings, []);
});

test("terminal missions are excluded", () => {
  const r = detectCooStagnation(["completed", "failed", "cancelled"].map((status, i) => ({ id: "m" + i, status, updated_at: iso(500) })), [], { now: NOW });
  assert.deepEqual(r.missionFindings, []);
});

test("assigned todo task is alerted after 45 minutes, unassigned todo is ignored", () => {
  const r = detectCooStagnation([], [
    { id: "t1", status: "todo", assigned_agent_id: "a1", created_at: iso(45) },
    { id: "t2", status: "todo", created_at: iso(200) }
  ], { now: NOW });
  assert.equal(r.taskFindings.length, 1);
  assert.equal(r.taskFindings[0].reasonCode, "assigned_not_started");
});

test("in-progress task is alerted after 60 minutes and due-overdue severity is critical", () => {
  const r = detectCooStagnation([], [{ id: "t1", status: "in_progress", updated_at: iso(61), due_at: iso(1), progress_percent: 20 }], { now: NOW });
  assert.equal(r.taskFindings[0].reasonCode, "task_no_progress");
  assert.equal(r.taskFindings[0].severity, "critical");
});

test("in-progress task updated recently, completed, blocked or cancelled is ignored", () => {
  const r = detectCooStagnation([], [
    { id: "t1", status: "in_progress", updated_at: iso(10), progress_percent: 20 },
    { id: "t2", status: "in_progress", updated_at: iso(100), progress_percent: 100 },
    { id: "t3", status: "blocked", updated_at: iso(100) },
    { id: "t4", status: "cancelled", updated_at: iso(100) },
    { id: "t5", status: "done", updated_at: iso(100) }
  ], { now: NOW });
  assert.deepEqual(r.taskFindings, []);
});

test("invalid timestamps are ignored rather than creating false-positive alerts", () => {
  const r = detectCooStagnation([{ id: "m1", status: "planning", updated_at: "not-a-date" }], [{ id: "t1", status: "in_progress", updated_at: "bad" }], { now: NOW });
  assert.deepEqual(r, { missionFindings: [], taskFindings: [] });
});

test("threshold overrides are bounded to positive finite values and fallback defaults", () => {
  const r = detectCooStagnation([{ id: "m1", status: "queued", run_after: iso(2) }], [], { now: NOW, queuedMissionMinutes: 2 });
  assert.equal(r.missionFindings.length, 1);
  const invalid = detectCooStagnation([{ id: "m2", status: "queued", run_after: iso(20) }], [], { now: NOW, queuedMissionMinutes: 0 });
  assert.equal(invalid.missionFindings[0].thresholdMinutes, 15);
});

test("COO alert lifecycle is wired to stagnation detection and clears to pending verification", async () => {
  const source = await readFile(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(source, /detectCooStagnation\(missions,\s*tasks,\s*\{\s*now\s*\}\)/);
  assert.match(source, /type:\s*"mission_stagnant"/);
  assert.match(source, /type:\s*"task_stagnant"/);
  assert.match(source, /alert\.alert_type\s*===\s*"mission_stagnant"/);
  assert.match(source, /alert\.alert_type\s*===\s*"task_stagnant"/);
  assert.match(source, /condition_cleared_pending_verification/);
  assert.match(source, /found\\[0\\]\\.severity !== alert\\.severity/);
  assert.match(source, /key: "mission-stagnant:"/);
  assert.match(source, /key: "task-stagnant:"/);
  assert.match(source, /severity: alert.severity, title: alert.title, description: alert.description, updated_at: refreshedAt/);
});
