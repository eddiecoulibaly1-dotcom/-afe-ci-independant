import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertCooMissionInput } from "../src/coo-agent-kernel.js";
import { classifyRetryFailure } from "../src/autonomous-agents/retry-policy.js";

test("preflight prevents any paid provider invocation for malformed mission task input", () => {
  let calls = 0;
  function execute(input: unknown) { assertCooMissionInput(input); calls++; }
  for (const input of [{cooTasks: null}, {cooTasks: {}}, {cooTasks: [null]}, {cooTasks: [{id: 1}]},
    {cooTasks: [{id: " a"}]}, {cooTasks: [{id: "a"},{id: "a"}]}, {cooTasks: Array.from({length:101}, (_,i)=>({id:String(i)}))}]) {
    assert.throws(()=>execute(input), /AGENT_KERNEL_INVALID_TASK_CONTEXT/);
  }
  assert.equal(calls, 0);
  execute({cooTasks: [{id:"a"},{id:"b"}]});
  execute({});
  execute(null);
  assert.equal(calls, 3);
});
test("permanent context error is not retried; actual HTTP 429 still is", () => {
  assert.equal(classifyRetryFailure(new Error("AGENT_KERNEL_INVALID_TASK_CONTEXT")).retryable, false);
  assert.equal(classifyRetryFailure(new Error("HTTP 429")).retryable, true);
});
test("both real COO invocation paths preflight before calling the model", () => {
  const worker = readFileSync(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
  assert.equal((worker.match(/assertCooMissionInput\(mission\.input_context\);const output=await callModel<MissionResult>\(/g)??[]).length, 2);
});
