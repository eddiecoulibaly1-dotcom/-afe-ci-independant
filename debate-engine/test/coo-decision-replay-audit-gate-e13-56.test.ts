import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("E13.56 verifies audit evidence after persistence and before any approval-triggered resume", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  const route = platform.slice(platform.indexOf('resource === "orchestrations" && p[6] && p[7] === "decisions"'));
  const persisted = route.indexOf("await audit(workspaceId, user.id, \"coo.orchestration.dg_decision\"");
  const changedGate = route.indexOf("assertCooDecisionAuditIntegrity(await readCooDecisionAuditIntegrity(workspaceId, run, applied.entries))");
  const changedResume = route.indexOf("const resume = resumeEligible ? await orchestrateCooInstruction");
  assert.ok(persisted >= 0 && changedGate > persisted && changedResume > changedGate, "new decisions must verify durable evidence before resuming");
});

test("E13.56 fail-closed idempotent replay checks evidence before recovery", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  const route = platform.slice(platform.indexOf('resource === "orchestrations" && p[6] && p[7] === "decisions"'));
  const replayGate = route.indexOf("assertCooDecisionAuditIntegrity(await readCooDecisionAuditIntegrity(workspaceId, run, existingRegister))");
  const replayResume = route.indexOf("const resume = resumeEligible ? await orchestrateCooInstruction", replayGate);
  assert.ok(replayGate >= 0 && replayResume > replayGate, "idempotent retry must not dispatch without verified audit evidence");
  assert.match(platform, /decision_audit_recovery_required/);
});

test("E13.56 audit evidence recheck is workspace/run scoped and read-only", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(platform, /async function readCooDecisionAuditIntegrity\(workspaceId: string, run: any, entries: CooDecisionRegisterEntry\[\]\)/);
  assert.match(platform, /payload->>cooRunId=eq\./);
  assert.match(platform, /entity_id=eq\." \+ enc\(runId\)/);
  assert.match(platform, /assertCooDecisionAuditIntegrity/);
});
