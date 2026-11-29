import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { diagnoseCooDecisionAuditRecovery } from "../src/coo-decision-audit-recovery.js";

const issue = (code, severity = "error") => ({ code, severity, message: "Fixture " + code });

test("E13.59 consistent audit evidence requires no repair and allows recovery", () => {
  const result = diagnoseCooDecisionAuditRecovery({ status: "consistent", issues: [], checkedDecisions: 2 });
  assert.equal(result.severity, "none");
  assert.equal(result.auditGatePassed, true);
  assert.equal(result.automaticRepairAllowed, false);
  assert.equal(result.issueDiagnostics.length, 0);
});

test("E13.59 missing event and audit recommendations preserve history and block recovery", () => {
  const result = diagnoseCooDecisionAuditRecovery({ status: "inconsistent", issues: [issue("decision_audit_event_missing"), issue("decision_audit_record_missing")] });
  assert.equal(result.severity, "critical");
  assert.equal(result.auditGatePassed, false);
  assert.equal(result.automaticRepairAllowed, false);
  assert.match(result.recommendedNextStep, /Suspendre reprise et dispatch/);
  assert.match(result.issueDiagnostics[0].nextStep, /ne pas fabriquer/);
  assert.match(result.issueDiagnostics[1].nextStep, /ne pas append automatiquement/);
});

test("E13.59 duplicate evidence recommends preserving rows instead of deleting", () => {
  const result = diagnoseCooDecisionAuditRecovery({ status: "inconsistent", issues: [issue("decision_audit_event_duplicate"), issue("decision_audit_record_duplicate")] });
  assert.ok(result.issueDiagnostics.every(item => /aucune suppression automatique|préserver toutes les lignes/.test(item.nextStep)));
  assert.equal(result.auditGatePassed, false);
});

test("E13.59 actor and payload mismatches do not recommend changing attribution", () => {
  const result = diagnoseCooDecisionAuditRecovery({ status: "inconsistent", issues: [issue("decision_audit_event_actor_mismatch"), issue("decision_audit_record_payload_mismatch")] });
  assert.match(result.issueDiagnostics[0].nextStep, /ne jamais réécrire l'attribution/);
  assert.match(result.issueDiagnostics[1].nextStep, /préserver la ligne originale/);
});

test("E13.59 truncated coverage remains unverified and never infers missing evidence", () => {
  const result = diagnoseCooDecisionAuditRecovery({ status: "unverified", issues: [issue("decision_audit_coverage_truncated", "warning")] });
  assert.equal(result.severity, "warning");
  assert.equal(result.auditGatePassed, false);
  assert.match(result.recommendedNextStep, /ne pas interpréter les absences/);
  assert.match(result.issueDiagnostics[0].nextStep, /ne conclure ni à la présence ni à l'absence/);
});

test("E13.59 unknown issue code uses a safe human-review fallback", () => {
  const result = diagnoseCooDecisionAuditRecovery({ status: "inconsistent", issues: [issue("future_unknown_code")] });
  assert.match(result.issueDiagnostics[0].nextStep, /escalader à la DG et à l'audit indépendant/);
  assert.equal(result.automaticRepairAllowed, false);
});

test("E13.59 orchestrations UI includes diagnostic and safe recovery guidance", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(platform, /diagnoseCooDecisionAuditRecovery\(audit\)/);
  assert.match(platform, /Diagnostic et reprise sûre/);
  assert.match(platform, /diagnosis\.recommendedNextStep/);
  assert.match(platform, /diagnosis\.automaticRepairAllowed/);
  assert.match(platform, /diagnosis\.auditGatePassed/);
  });
