import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildCooDecisionAuditEvidenceInventory } from "../src/coo-decision-audit-evidence-inventory.js";

const runId = "run-60";
const decisionId = runId + ":dg:0";
const entry = (status = "approved") => ({
  id: decisionId, label: "Décision DG test", status, required: true, decision: status === "pending" ? null : "approve",
  decidedBy: status === "pending" ? null : "user-1", decidedAt: status === "pending" ? null : "2026-11-29T17:00:00.000Z",
  note: "secret note must not be returned"
});
const event = (id = "event-1", overrides = {}) => ({
  id, event_type: "coo.orchestration.dg_decision", agent_id: "coo-1", actor_type: "human", actor_id: "user-1",
  created_at: "2026-11-29T17:00:02.000Z", payload: { cooRunId: runId, decisionId, decision: "approve", status: "approved", required: true, note: "secret payload" }, ...overrides
});
const audit = (id = "audit-1", overrides = {}) => ({
  id, action: "coo.orchestration.dg_decision", entity_type: "coo_run", entity_id: runId, actor_id: "user-1",
  created_at: "2026-11-29T17:00:03.000Z", details: { decisionId, decision: "approve", status: "approved", required: true, note: "secret payload" }, ...overrides
});
const integrity = (status = "consistent", issues = []) => ({ status, issues, checkedDecisions: 1 });

test("E13.60 inventories exact event and audit identifiers without exposing payloads", () => {
  const result = buildCooDecisionAuditEvidenceInventory(runId, [entry()], [event()], [audit()], integrity());
  assert.equal(result.status, "consistent");
  assert.equal(result.decisions[0].status, "complete");
  assert.equal(result.decisions[0].events[0].id, "event-1");
  assert.equal(result.decisions[0].auditRows[0].id, "audit-1");
  assert.equal(result.decisions[0].events[0].actorId, "user-1");
  assert.equal(result.decisions[0].events[0].createdAt, "2026-11-29T17:00:02.000Z");
  assert.equal(result.decisions[0].auditRows[0].createdAt, "2026-11-29T17:00:03.000Z");
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("secret payload"), false);
  assert.equal(serialized.includes("secret note"), false);
  assert.equal(serialized.includes("payload"), false);
  assert.equal(serialized.includes("details"), false);
});

test("E13.60 distinguishes missing event from missing audit when coverage is complete", () => {
  const missingEvent = buildCooDecisionAuditEvidenceInventory(runId, [entry()], [], [audit()], integrity());
  const missingAudit = buildCooDecisionAuditEvidenceInventory(runId, [entry()], [event()], [], integrity());
  const missingBoth = buildCooDecisionAuditEvidenceInventory(runId, [entry()], [], [], integrity());
  assert.equal(missingEvent.decisions[0].status, "missing_event");
  assert.equal(missingAudit.decisions[0].status, "missing_audit");
  assert.equal(missingBoth.decisions[0].status, "missing_both");
  assert.equal(missingBoth.status, "inconsistent");
});

test("E13.60 marks duplicate event and audit evidence explicitly", () => {
  const result = buildCooDecisionAuditEvidenceInventory(runId, [entry()], [event("e1"), event("e2")], [audit("a1"), audit("a2")], integrity());
  assert.equal(result.decisions[0].status, "duplicate_both");
  assert.ok(result.decisions[0].events.every(ref => ref.matchStatus === "duplicate"));
  assert.ok(result.decisions[0].auditRows.every(ref => ref.matchStatus === "duplicate"));
  assert.equal(result.status, "inconsistent");
});

test("E13.60 marks source mismatches on exact evidence references", () => {
  const issues = [
    { code: "decision_audit_event_actor_mismatch", severity: "error", message: "Actor mismatch for " + decisionId },
    { code: "decision_audit_record_payload_mismatch", severity: "error", message: "Payload mismatch for " + decisionId }
  ];
  const result = buildCooDecisionAuditEvidenceInventory(runId, [entry()], [event()], [audit()], integrity("inconsistent", issues));
  assert.equal(result.decisions[0].status, "mismatch");
  assert.equal(result.decisions[0].events[0].matchStatus, "mismatch");
  assert.equal(result.decisions[0].auditRows[0].matchStatus, "mismatch");
});

test("E13.60 separates orphan evidence from pending decisions", () => {
  const pending = entry("pending");
  const orphanEvent = event("event-orphan", { payload: { cooRunId: runId, decisionId: "unknown-dg-id" } });
  const pendingAudit = audit("audit-pending", { details: { decisionId, decision: null, status: "pending" } });
  const result = buildCooDecisionAuditEvidenceInventory(runId, [pending], [orphanEvent], [pendingAudit], integrity("inconsistent", [
    { code: "decision_audit_event_orphan", severity: "error", message: "Orphan event" },
    { code: "decision_audit_record_orphan", severity: "error", message: "Orphan audit" }
  ]));
  assert.equal(result.decisions[0].status, "pending");
  assert.equal(result.orphanEvents[0].id, "event-orphan");
  assert.equal(result.orphanAuditRows[0].id, "audit-pending");
  assert.equal(result.orphanEvents[0].matchStatus, "orphan");
  assert.equal(result.status, "inconsistent");
});

test("E13.60 incomplete read coverage remains unverified and does not infer missing proof", () => {
  const result = buildCooDecisionAuditEvidenceInventory(runId, [entry()], [event()], [], integrity("unverified", [
    { code: "decision_audit_coverage_truncated", severity: "warning", message: "coverage truncated" }
  ]), true);
  assert.equal(result.status, "unverified");
  assert.equal(result.decisions[0].status, "unverified");
  assert.equal(result.decisions[0].auditRows[0], undefined);
  assert.equal(result.decisions[0].events[0].matchStatus, "unverified");
});

test("E13.60 COO orchestration response and UI render the read-only inventory", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(platform, /buildCooDecisionAuditEvidenceInventory/);
  assert.match(platform, /decisionAuditEvidenceInventory/);
  assert.match(platform, /Inventaire traçable des preuves DG/);
  assert.match(platform, /Preuves orphelines/);
  assert.match(platform, /payloads et notes sont omis/);
});
