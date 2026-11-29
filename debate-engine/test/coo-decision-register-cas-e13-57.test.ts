import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("E13.57 decision mutation compare-and-swaps the persisted register and run status", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(platform, /plan->decisionRegister=eq\./);
  assert.match(platform, /plan->decisionRegister=is\.null/);
  assert.match(platform, /status=eq\." \+ enc\(String\(run\.status\)\)/);
  assert.match(platform, /decision_register_conflict/);
  assert.match(platform, /Prefer: "return=representation"/);
});

test("E13.57 concurrent conflict is rejected before audit append", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  const route = platform.slice(platform.indexOf('resource === "orchestrations" && p[6] && p[7] === "decisions"'));
  const patch = route.indexOf("const updatedRun = await db<any[]>");
  const conflict = route.indexOf("if (!updatedRun?.length) throw fail(\"decision_register_conflict");
  const eventAppend = route.indexOf("await db(\"afe_agent_events\"");
  assert.ok(patch >= 0 && conflict > patch && eventAppend > conflict, "CAS conflict must be rejected before event/audit append");
});
