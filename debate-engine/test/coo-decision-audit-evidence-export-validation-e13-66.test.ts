import { strict as assert } from "node:assert";
import test from "node:test";
import {
  COO_EVIDENCE_STRUCTURE_CSV_HEADERS,
  parseCooEvidenceCsv,
  validateCooEvidenceCsvStructure,
  validateCooEvidenceJsonStructure,
  validateCooEvidenceManifestStructure,
} from "../src/coo-decision-audit-evidence-export-validation.js";

const ref = {
  source: "agent_event",
  id: "evt-1",
  decisionId: "decision-1",
  actorId: null,
  actorType: "agent",
  agentId: "agent-1",
  action: "decision_evidence",
  entityType: "decision",
  entityId: "decision-1",
  createdAt: "2026-11-29T20:00:00.000Z",
  matchStatus: "matched",
};
const validJson = () => ({
  schemaVersion: 1,
  runId: "run-1",
  exportedAt: "2026-11-29T20:00:00.000Z",
  inventoryStatus: "consistent",
  coverageTruncated: false,
  orphanEvidenceTruncated: false,
  exportTruncated: false,
  decisionCount: 1,
  decidedCount: 1,
  totalEventEvidence: 1,
  totalAuditEvidence: 1,
  decisions: [{
    decisionId: "decision-1",
    label: "Decision one",
    decisionStatus: "approved",
    decision: "approve",
    required: true,
    decidedBy: "reviewer-1",
    decidedAt: "2026-11-29T20:00:00.000Z",
    evidenceStatus: "complete",
    evidence: [{ ...ref }, { ...ref, source: "workspace_audit", id: "audit-1", actorType: null, agentId: null, action: "coo.orchestration.dg_decision", entityType: "coo_run", entityId: "run-1" }],
    evidenceTruncated: false,
  }],
  orphanEvents: [],
  orphanAuditRows: [],
});
const csvRow = (overrides: Record<string, string> = {}) => {
  const row = [
    "1", "run-1", "2026-11-29T20:00:00.000Z", "consistent", "false", "false", "false",
    "decision-1", "Decision one", "approved", "approve", "true", "reviewer-1",
    "2026-11-29T20:00:00.000Z", "agent_event", "evt-1", "actor-1", "agent", "agent-1",
    "", "", "", "2026-11-29T20:00:00.000Z", "matched", "false",
  ];
  const indexes: Record<string, number> = { runId: 1, exportedAt: 2, inventoryStatus: 3, decisionStatus: 9, decision: 10, required: 11, evidenceSource: 14, evidenceId: 15, evidenceCreatedAt: 22, evidenceMatchStatus: 23 };
  for (const [key, value] of Object.entries(overrides)) { const index = indexes[key]; if (index !== undefined) row[index] = value; }
  return row;
};
const csv = (input: string[] | string[][] = csvRow()) => {
  const rows = Array.isArray(input[0]) ? input as string[][] : [input as string[]];
  return COO_EVIDENCE_STRUCTURE_CSV_HEADERS.join(",") + "\r\n" + rows.map(row => row.map(value => /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value).join(",")).join("\r\n") + "\r\n";
};
const auditCsvRow = () => { const row=csvRow(); row[14]="workspace_audit"; row[15]="audit-1"; row[17]=""; row[18]=""; row[19]="coo.orchestration.dg_decision"; row[20]="coo_run"; row[21]="run-1"; return row; };

test("E13.66 accepts valid allowlisted JSON export", () => {
  assert.equal(validateCooEvidenceJsonStructure(validJson()).valid, true);
});
test("E13.66 rejects unexpected and sensitive JSON keys", () => {
  const payload = validJson() as Record<string, unknown>;
  payload.notes = "sensitive";
  const result = validateCooEvidenceJsonStructure(payload);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("payload:unexpected-field:notes"));
});
test("E13.66 rejects nested extra payload fields", () => {
  const payload = validJson();
  (payload.decisions[0] as Record<string, unknown>).payload = { secret: "not allowed" };
  const result = validateCooEvidenceJsonStructure(payload);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("unexpected-field:payload")));
});
test("E13.66 rejects count and schema mismatches", () => {
  const payload = validJson();
  payload.decisionCount = 2;
  payload.schemaVersion = 2;
  const result = validateCooEvidenceJsonStructure(payload);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("payload:schemaVersion"));
  assert.ok(result.errors.includes("payload:decisionCount-mismatch"));
});
test("E13.66 rejects unsupported evidence source and invalid timestamps", () => {
  const payload = validJson();
  payload.decisions[0].evidence[0].source = "private_payload" as typeof ref.source;
  payload.decisions[0].evidence[0].createdAt = "not-a-date";
  const result = validateCooEvidenceJsonStructure(payload);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("decision[0].evidence[0]:source"));
  assert.ok(result.errors.includes("decision[0].evidence[0]:createdAt-format"));
});
test("E13.66 accepts a valid CSV header and row", () => {
  assert.equal(validateCooEvidenceCsvStructure(csv([csvRow(),auditCsvRow()])).valid, true);
});
test("E13.66 rejects unexpected CSV headers and extra columns", () => {
  const header = [...COO_EVIDENCE_STRUCTURE_CSV_HEADERS, "secret"];
  const row = [...csvRow(), "sensitive"];
  const result = validateCooEvidenceCsvStructure(header.join(",") + "\n" + row.join(",") + "\n");
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("csv:header-mismatch"));
});
test("E13.66 rejects malformed quoting and row width", () => {
  const parsed = parseCooEvidenceCsv('a,b\n"unterminated,c\n');
  assert.ok(parsed.errors.includes("csv:unterminated-quote"));
  const badRow = csvRow().slice(0, -1);
  const result = validateCooEvidenceCsvStructure(csv(badRow));
  assert.ok(result.errors.includes("csv:row-2:column-count"));
});
test("E13.66 rejects formula-risk cells unless exporter escaped them", () => {
  const dangerous=csvRow(); dangerous[8]="=SUM(1,2)";
  assert.ok(validateCooEvidenceCsvStructure(csv(dangerous)).errors.includes("csv:row-2:formula-risk"));
  const safe=csvRow(); safe[8]="'=SUM(1,2)";
  const safeAudit=auditCsvRow(); safeAudit[8]=safe[8];
  assert.equal(validateCooEvidenceCsvStructure(csv([safe,safeAudit])).valid, true);
});
test("E13.66 CSV parser handles quoted commas, quotes and line breaks", () => {
  const parsed = parseCooEvidenceCsv('a,b\r\n"line 1\nline 2","a""b"\r\n');
  assert.equal(parsed.errors.length, 0);
  assert.deepEqual(parsed.rows, [["a","b"],["line 1\nline 2",'a"b']]);
});

const validManifest = (format: "json" | "csv" = "json") => ({
  manifestVersion: 1,
  scope: "workspace-scoped-run-inventory",
  runId: "run-1",
  format,
  filename: format === "json" ? "report.json" : "report.csv",
  exportedAt: "2026-11-29T20:00:00.000Z",
  sha256: "a".repeat(64),
  byteLength: 100,
  inventoryStatus: "consistent",
  coverageTruncated: false,
  orphanEvidenceTruncated: false,
  exportTruncated: false,
  decisionCount: 1,
  decidedCount: 1,
  totalEventEvidence: 1,
  totalAuditEvidence: 0,
});
test("E13.66 accepts a well-formed allowlisted manifest", () => {
  assert.equal(validateCooEvidenceManifestStructure(validManifest()).valid, true);
});
test("E13.66 rejects extra manifest fields and unsafe filenames", () => {
  const manifest = { ...validManifest(), payload: { secret: "x" }, filename: "../report.json" };
  const result = validateCooEvidenceManifestStructure(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("manifest:unexpected-field:payload"));
  assert.ok(result.errors.includes("manifest:filename"));
});
test("E13.66 JSON metadata must match the sidecar manifest", () => {
  const result = validateCooEvidenceJsonStructure(validJson(), { ...validManifest("json"), totalAuditEvidence: 1 });
  assert.equal(result.valid, true, result.errors.join("; "));
  const mismatch = validateCooEvidenceJsonStructure(validJson(), { ...validManifest("json"), runId: "other-run" });
  assert.equal(mismatch.valid, false);
  assert.ok(mismatch.errors.includes("payload:manifest-runId"));
});
test("E13.66 CSV counts and metadata must match the sidecar manifest", () => {
  assert.equal(validateCooEvidenceCsvStructure(csv([csvRow(),auditCsvRow()]), { ...validManifest("csv"), totalAuditEvidence: 1 }).valid, true);
  const mismatch = validateCooEvidenceCsvStructure(csv([csvRow(),auditCsvRow()]), { ...validManifest("csv"), totalAuditEvidence: 1, totalEventEvidence: 2 });
  assert.equal(mismatch.valid, false);
  assert.ok(mismatch.errors.includes("csv:event-count-mismatch"));
});

test("E13.66 rejects evidence placed in the wrong orphan source bucket", () => {
  const payload = validJson();
  payload.orphanEvents.push({ ...ref, source: "workspace_audit" });
  const result = validateCooEvidenceJsonStructure(payload);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("orphanEvents[0]:source-mismatch"));
});


test("E13.67 JSON enforces decision state, status, parent scope and exact evidence counts", () => {
  const pending=validJson(); pending.decidedCount=0; pending.decisions[0].decisionStatus="pending"; pending.decisions[0].decision=null; pending.decisions[0].decidedBy=null; pending.decisions[0].decidedAt=null; pending.decisions[0].evidenceStatus="pending"; pending.decisions[0].evidence=[]; pending.totalEventEvidence=0; pending.totalAuditEvidence=0;
  assert.equal(validateCooEvidenceJsonStructure(pending).valid,true);
  const bad=validJson(); bad.decisions[0].decisionStatus="pending";
  const result=validateCooEvidenceJsonStructure(bad); assert.ok(result.errors.includes("decision[0]:pending-decision")); assert.ok(result.errors.includes("decision[0]:pending-evidenceStatus")); assert.ok(result.errors.includes("decision[0]:pending-evidence"));
  const mismatch=validJson(); mismatch.decisions[0].evidence[0].decisionId="other"; assert.ok(validateCooEvidenceJsonStructure(mismatch).errors.includes("decision[0].evidence[0]:decisionId-mismatch"));
  const countMismatch=validJson(); countMismatch.totalEventEvidence=2; assert.ok(validateCooEvidenceJsonStructure(countMismatch).errors.includes("payload:totalEventEvidence-mismatch"));
});
test("E13.67 manifest requires matching format extension and nonzero size", () => {
  const bad={...validManifest("json"),filename:"report.csv",byteLength:0}; const result=validateCooEvidenceManifestStructure(bad);
  assert.ok(result.errors.includes("manifest:filename-format")); assert.ok(result.errors.includes("manifest:byteLength"));
});
test("E13.67 CSV rejects inconsistent decision metadata across repeated evidence rows", () => {
  const first=csvRow(), second=csvRow(); second[15]="evt-2"; second[8]="changed label";
  const result=validateCooEvidenceCsvStructure(csv([first,second])); assert.ok(result.errors.includes("csv:row-3:decision-row-mismatch"));
});


test("E13.67 CSV validates decision state and orphan evidence rows", () => {
  const badDecision=csvRow(); badDecision[9]="rejected"; badDecision[10]="approve";
  assert.ok(validateCooEvidenceCsvStructure(csv(badDecision)).errors.includes("csv:row-2:decision-status-mismatch"));
  const orphan=csvRow(); orphan[3]="inconsistent"; orphan[7]=""; orphan[8]=""; orphan[9]="orphan"; orphan[10]=""; orphan[11]=""; orphan[12]=""; orphan[13]=""; orphan[23]="orphan"; orphan[24]="";
  assert.equal(validateCooEvidenceCsvStructure(csv(orphan)).valid,true);
  orphan[23]="matched"; assert.ok(validateCooEvidenceCsvStructure(csv(orphan)).errors.includes("csv:row-2:orphan-matchStatus"));
});


test("E13.67 consistent CSV decisions require one matched row from each evidence source", () => {
  const incomplete=csvRow();
  assert.ok(validateCooEvidenceCsvStructure(csv(incomplete)).errors.includes("csv:consistent-decision-evidence:decision-1"));
  const complete=csv([csvRow(),auditCsvRow()]);
  assert.equal(validateCooEvidenceCsvStructure(complete).valid,true);
});
