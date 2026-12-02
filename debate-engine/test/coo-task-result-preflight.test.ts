import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { validateCooTaskResultCoverage, validateCooTaskResultPreflight, cooMissionEventIdempotencyKey } from "../src/coo-idempotency.js";

test("COO task coverage accepts an exact set independent of model ordering", () => {
  assert.deepEqual(
    validateCooTaskResultCoverage(["task-a", "task-b"], [{ taskId: "task-b" }, { taskId: "task-a" }]),
    ["task-b", "task-a"]
  );
});

test("COO task coverage rejects missing and unexpected task results", () => {
  assert.throws(
    () => validateCooTaskResultCoverage(["task-a", "task-b"], [{ taskId: "task-a" }]),
    /ne couvre pas toutes les tâches/
  );
  assert.throws(
    () => validateCooTaskResultCoverage(["task-a"], [{ taskId: "task-a" }, { taskId: "task-extra" }]),
    /ne couvre pas toutes les tâches/
  );
});

test("COO task coverage rejects duplicate or empty result identifiers", () => {
  assert.throws(
    () => validateCooTaskResultCoverage(["task-a"], [{ taskId: "task-a" }, { taskId: "task-a" }]),
    /Duplicate COO task result/
  );
  assert.throws(
    () => validateCooTaskResultCoverage(["task-a"], [{ taskId: "" }]),
    /empty taskId/
  );
});

test("COO task identifiers with surrounding whitespace are rejected rather than Map-mismatched", () => {
  assert.throws(
    () => validateCooTaskResultCoverage(["task-a"], [{ taskId: " task-a" }]),
    /task result taskId contains surrounding whitespace/
  );
  assert.throws(
    () => validateCooTaskResultCoverage([" task-a"], [{ taskId: "task-a" }]),
    /expected taskId contains surrounding whitespace/
  );
});

test("COO expected task definitions must also be unique and non-empty", () => {
  assert.throws(
    () => validateCooTaskResultCoverage(["task-a", "task-a"], [{ taskId: "task-a" }]),
    /expected task list contains an empty or duplicate/
  );
  assert.throws(
    () => validateCooTaskResultCoverage([""], [{ taskId: "" }]),
    /expected task list contains an empty or duplicate/
  );
});

test("task-result preflight rejects invalid status, progress, deliverables and blocked reasons", () => {
  const base = { taskId: "task-a", status: "in_progress", progressPercent: 40, deliverable: "", blockedReason: "" };
  assert.deepEqual(validateCooTaskResultPreflight(["task-a"], [base]), { taskIds: ["task-a"], blockedCount: 0 });
  assert.throws(() => validateCooTaskResultPreflight(["task-a"], [{ ...base, status: "unknown" }]), /COO_TASK_STATUS_INVALID/);
  assert.throws(() => validateCooTaskResultPreflight(["task-a"], [{ ...base, progressPercent: Number.NaN }]), /COO_TASK_PROGRESS_INVALID/);
  assert.throws(() => validateCooTaskResultPreflight(["task-a"], [{ ...base, progressPercent: 101 }]), /COO_TASK_PROGRESS_INVALID/);
  assert.throws(() => validateCooTaskResultPreflight(["task-a"], [{ ...base, status: "done", progressPercent: 99, deliverable: "A sufficiently long deliverable" }]), /COO_TASK_DONE_PROGRESS_INVALID/);
  assert.throws(() => validateCooTaskResultPreflight(["task-a"], [{ ...base, status: "done", progressPercent: 100, deliverable: "short" }]), /COO_TASK_DONE_DELIVERABLE_MISSING/);
  assert.throws(() => validateCooTaskResultPreflight(["task-a"], [{ ...base, status: "blocked", blockedReason: "   " }]), /COO_TASK_BLOCKED_REASON_MISSING/);
  assert.equal(validateCooTaskResultPreflight(["task-a"], [{ ...base, status: "blocked", blockedReason: "Dépendance externe", progressPercent: 25 }]).blockedCount, 1);
});

test("both COO worker paths validate complete task-result semantics before writing deliverables or review events", () => {
  const worker = readFileSync(
    fileURLToPath(new URL("../src/autonomous-agents/worker.ts", import.meta.url)),
    "utf8"
  );
  const preflights = [...worker.matchAll(/validateMissionTaskCoverage\(mission,output\)/g)].map(match => match.index ?? -1);
  const deliverableWrites = [...worker.matchAll(/await recordMissionDeliverables\(claim,output\)/g)].map(match => match.index ?? -1);
  const reviewWrites = [...worker.matchAll(/await recordMissionReview\(claim,mission,output,provider\)/g)].map(match => match.index ?? -1);
  assert.equal(preflights.length, 2);
  assert.equal(deliverableWrites.length, 2);
  assert.ok(worker.includes("validateCooTaskResultPreflight(tasks.map((task:any)=>task?.id),results).taskIds"));
  assert.equal(reviewWrites.length, 2);
  for (let index = 0; index < 2; index++) {
    assert.ok(preflights[index] < deliverableWrites[index], "task coverage must precede deliverable persistence");
    assert.ok(preflights[index] < reviewWrites[index], "task coverage must precede review persistence");
  }
});


test("COO mission event idempotency key is stable across object key order", () => {
  const a = cooMissionEventIdempotencyKey({
    workspaceId: "workspace-1", missionId: "mission-1", eventType: "mission.deliverables.submitted",
    payload: { summary: "done", nested: { b: 2, a: 1 } }
  });
  const b = cooMissionEventIdempotencyKey({
    workspaceId: "workspace-1", missionId: "mission-1", eventType: "mission.deliverables.submitted",
    payload: { nested: { a: 1, b: 2 }, summary: "done" }
  });
  assert.equal(a, b);
});

test("COO mission event idempotency key changes with mission, event type or payload", () => {
  const base = { workspaceId: "workspace-1", missionId: "mission-1", eventType: "mission.deliverables.submitted", payload: { summary: "done" } };
  assert.notEqual(cooMissionEventIdempotencyKey(base), cooMissionEventIdempotencyKey({ ...base, payload: { summary: "changed" } }));
  assert.notEqual(cooMissionEventIdempotencyKey(base), cooMissionEventIdempotencyKey({ ...base, missionId: "mission-2" }));
  assert.notEqual(cooMissionEventIdempotencyKey(base), cooMissionEventIdempotencyKey({ ...base, eventType: "mission.evidence.reviewed" }));
});

test("COO mission event idempotency rejects incomplete identity", () => {
  assert.throws(
    () => cooMissionEventIdempotencyKey({ workspaceId: "", missionId: "mission-1", eventType: "event", payload: {} }),
    /identity must be non-empty/
  );
});

test("COO replay lookup targets the exact idempotency key without a 1000-event window", () => {
  const worker = readFileSync(
    fileURLToPath(new URL("../src/autonomous-agents/worker.ts", import.meta.url)),
    "utf8"
  );
  assert.ok(worker.includes("payload->>idempotency_key=eq."));
  assert.ok(worker.includes("select=id&limit=1"));
  assert.ok(!worker.includes("select=payload&order=created_at.desc&limit=1000"));
});

test("both publication events use read-before-write idempotency keys", () => {
  const worker = readFileSync(
    fileURLToPath(new URL("../src/autonomous-agents/worker.ts", import.meta.url)),
    "utf8"
  );
  assert.equal((worker.match(/recordCooMissionEventOnce\(claim,/g) ?? []).length, 2);
  assert.ok(worker.includes("payload->>idempotency_key=eq."));
  assert.match(worker, /mission\.deliverables\.submitted/);
  assert.match(worker, /mission\.evidence\.reviewed/);
});
