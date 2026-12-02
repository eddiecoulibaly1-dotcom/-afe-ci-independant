import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { validateCooTaskResultCoverage } from "../src/coo-idempotency.js";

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

test("both COO worker paths validate task coverage before writing deliverables or review events", () => {
  const worker = readFileSync(
    fileURLToPath(new URL("../src/autonomous-agents/worker.ts", import.meta.url)),
    "utf8"
  );
  const preflights = [...worker.matchAll(/validateMissionTaskCoverage\(mission,output\)/g)].map(match => match.index ?? -1);
  const deliverableWrites = [...worker.matchAll(/await recordMissionDeliverables\(claim,output\)/g)].map(match => match.index ?? -1);
  const reviewWrites = [...worker.matchAll(/await recordMissionReview\(claim,mission,output,provider\)/g)].map(match => match.index ?? -1);
  assert.equal(preflights.length, 2);
  assert.equal(deliverableWrites.length, 2);
  assert.equal(reviewWrites.length, 2);
  for (let index = 0; index < 2; index++) {
    assert.ok(preflights[index] < deliverableWrites[index], "task coverage must precede deliverable persistence");
    assert.ok(preflights[index] < reviewWrites[index], "task coverage must precede review persistence");
  }
});
