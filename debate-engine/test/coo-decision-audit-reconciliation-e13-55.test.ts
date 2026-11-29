import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCooDecisionRegister, applyCooDecisionRegister, reconcileCooDecisionAudit } from "../src/coo-planning.js";

const runId = "run-e13-55";
const cooAgentId = "coo-agent";
const decidedAt = "2026-11-29T15:00:00Z";
const register = () => createCooDecisionRegister(runId, [], ["Action sensible"]);
const approved = () => applyCooDecisionRegister(register(), runId + ":dg:sensitive", "approve", "Décision DG documentée.", "dg-user", decidedAt).entries;
const event = (entries = approved()) => {
  const item = entries[0];
  return {
    id: "event-1",
    agent_id: cooAgentId,
    actor_type: "human",
    actor_id: item.decidedBy,
    event_type: "coo.orchestration.dg_decision",
    payload: { cooRunId: runId, decisionId: item.id, decision: item.decision, required: item.required, note: item.note, status: item.status },
    created_at: "2026-11-29T15:00:20Z"
  };
};
const audit = (entries = approved()) => {
  const item = entries[0];
  return {
    id: 100,
    actor_id: item.decidedBy,
    action: "coo.orchestration.dg_decision",
    entity_type: "coo_run",
    entity_id: runId,
    details: { decisionId: item.id, decision: item.decision, required: item.required, status: item.status },
    created_at: "2026-11-29T15:00:25Z"
  };
};

test("E13.55 reconciles a DG decision to its event and audit row", () => {
  const entries = approved();
  const result = reconcileCooDecisionAudit(runId, cooAgentId, entries, [event(entries)], [audit(entries)]);
  assert.equal(result.status, "consistent");
  assert.equal(result.checkedDecisions, 1);
  assert.deepEqual(result.issues, []);
});

test("E13.55 reports missing event and audit evidence for a decided entry", () => {
  const result = reconcileCooDecisionAudit(runId, cooAgentId, approved(), [], []);
  assert.equal(result.status, "inconsistent");
  assert.ok(result.issues.some(issue => issue.code === "decision_audit_event_missing"));
  assert.ok(result.issues.some(issue => issue.code === "decision_audit_record_missing"));
});

test("E13.55 detects duplicated and mismatched event/audit records", () => {
  const entries = approved();
  const badEvent = { ...event(entries), actor_id: "other-user", payload: { ...event(entries).payload, note: "Note divergente." } };
  const badAudit = { ...audit(entries), actor_id: "other-user", details: { ...audit(entries).details, decision: "reject" } };
  const result = reconcileCooDecisionAudit(runId, cooAgentId, entries, [event(entries), badEvent], [audit(entries), badAudit]);
  assert.equal(result.status, "inconsistent");
  for (const code of ["decision_audit_event_duplicate", "decision_audit_record_duplicate", "decision_audit_event_actor_mismatch", "decision_audit_event_payload_mismatch", "decision_audit_record_actor_mismatch", "decision_audit_record_payload_mismatch"]) {
    assert.ok(result.issues.some(issue => issue.code === code), "expected " + code);
  }
});

test("E13.55 detects event/audit timestamps that diverge from each other", () => {
  const entries = approved();
  const result = reconcileCooDecisionAudit(runId, cooAgentId, entries, [event(entries)], [{ ...audit(entries), created_at: "2026-11-29T15:08:00Z" }]);
  assert.equal(result.status, "inconsistent");
  assert.ok(result.issues.some(issue => issue.code === "decision_audit_timestamp_pair_mismatch"));
});

test("E13.55 pending decisions require no audit, but stray evidence is an orphan", () => {
  const pending = register();
  assert.equal(reconcileCooDecisionAudit(runId, cooAgentId, pending, [], []).status, "consistent");
  const result = reconcileCooDecisionAudit(runId, cooAgentId, pending, [event(approved())], [audit(approved())]);
  assert.equal(result.status, "inconsistent");
  assert.ok(result.issues.some(issue => issue.code === "decision_audit_event_orphan"));
  assert.ok(result.issues.some(issue => issue.code === "decision_audit_record_orphan"));
});

test("E13.55 limited evidence coverage is unverified and does not invent missing records", () => {
  const result = reconcileCooDecisionAudit(runId, cooAgentId, approved(), [], [], true);
  assert.equal(result.status, "unverified");
  assert.ok(result.issues.some(issue => issue.code === "decision_audit_coverage_truncated" && issue.severity === "warning"));
  assert.ok(!result.issues.some(issue => issue.code === "decision_audit_event_missing" || issue.code === "decision_audit_record_missing"));
});

test("E13.55 orchestrations API reads scoped decision event/audit evidence and exposes integrity to the UI", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(platform, /reconcileCooDecisionAudit\(run\.id, run\.coo_agent_id/);
  assert.match(platform, /event_type=eq\.coo\.orchestration\.dg_decision/);
  assert.match(platform, /payload->>cooRunId=in\.\(/);
  assert.match(platform, /debate_workspace_audit\?workspace_id=eq\./);
  assert.match(platform, /decisionAuditIntegrity/);
  assert.match(platform, /Audit DG incohérent/);
  assert.match(platform, /decision_audit_coverage_limited/);
});
