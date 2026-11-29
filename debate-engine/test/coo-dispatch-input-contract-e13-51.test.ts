import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const platform = await readFile(new URL("../src/coo-platform.ts", import.meta.url), "utf8");

test("E13.51 dispatch forwards validated priorities and deadlines without coercion or clamping", () => {
  const validationIndex = platform.indexOf("validateCooPlan(plan");
  const dispatchIndex = platform.indexOf("const rpcTasks = stream.tasks.map");
  assert.ok(validationIndex >= 0 && dispatchIndex > validationIndex, "plan validation must precede dispatch mapping");
  const mapping = platform.slice(dispatchIndex, platform.indexOf("let dispatchEntry", dispatchIndex));
  assert.match(mapping, /priority:\s*task\.priority/);
  assert.match(mapping, /task\.dueInHours\s*\*\s*3600000/);
  assert.doesNotMatch(mapping, /Number\(task\.priority\)|Math\.max\(1,\s*Math\.min\(5/);
  assert.doesNotMatch(mapping, /Number\(task\.dueInHours\)|Math\.max\(1,\s*Math\.min\(720/);
  assert.match(platform, /p_priority:\s*stream\.priority/);
});
