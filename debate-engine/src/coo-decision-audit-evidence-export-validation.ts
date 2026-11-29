export type CooEvidenceStructureValidation = { valid: boolean; errors: string[] };
const JSON_TOP_KEYS = ["schemaVersion","runId","exportedAt","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence","decisions","orphanEvents","orphanAuditRows"];
const JSON_DECISION_KEYS = ["decisionId","label","decisionStatus","decision","required","decidedBy","decidedAt","evidenceStatus","evidence","evidenceTruncated"];
const JSON_REF_KEYS = ["source","id","decisionId","actorId","actorType","agentId","action","entityType","entityId","createdAt","matchStatus"];
const MANIFEST_KEYS = ["manifestVersion","scope","runId","format","filename","exportedAt","sha256","byteLength","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence"];
const compareMetadata = (actual: Record<string, unknown>, manifest: Record<string, unknown>, errors: string[], label: string): void => {
  for (const key of ["runId","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence"]) if (actual[key] !== manifest[key]) errors.push(label + ":manifest-" + key);
  if (actual.exportedAt !== manifest.exportedAt) errors.push(label + ":manifest-exportedAt");
};
export function validateCooEvidenceManifestStructure(value: unknown): CooEvidenceStructureValidation {
  const errors: string[] = [], m = record(value);
  exactKeys(m, MANIFEST_KEYS, "manifest", errors);
  if (m.manifestVersion !== 1) errors.push("manifest:version");
  if (m.scope !== "workspace-scoped-run-inventory") errors.push("manifest:scope");
  if (!nonEmpty(m.runId)) errors.push("manifest:runId");
  if (m.format !== "json" && m.format !== "csv") errors.push("manifest:format");
  if (!nonEmpty(m.filename) || m.filename.includes("/") || m.filename.includes("\\") || m.filename.includes("..")) errors.push("manifest:filename");
  if (!dateString(m.exportedAt)) errors.push("manifest:exportedAt");
  if (typeof m.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(m.sha256)) errors.push("manifest:sha256");
  if (!count(m.byteLength)) errors.push("manifest:byteLength");
  if (!status(m.inventoryStatus)) errors.push("manifest:inventoryStatus");
  for (const key of ["coverageTruncated","orphanEvidenceTruncated","exportTruncated"]) if (!boolean(m[key])) errors.push("manifest:" + key);
  for (const key of ["decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence"]) if (!count(m[key])) errors.push("manifest:" + key);
  return { valid: errors.length === 0, errors };
}
export const COO_EVIDENCE_STRUCTURE_CSV_HEADERS = ["schemaVersion","runId","exportedAt","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionId","decisionLabel","decisionStatus","decision","required","decidedBy","decidedAt","evidenceSource","evidenceId","evidenceActorId","evidenceActorType","evidenceAgentId","evidenceAction","evidenceEntityType","evidenceEntityId","evidenceCreatedAt","evidenceMatchStatus","evidenceTruncated"] as const;
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const own = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
const exactKeys = (value: Record<string, unknown>, allowed: readonly string[], label: string, errors: string[]): void => {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) errors.push(label + ":unexpected-field:" + key);
  for (const key of allowed) if (!own(value, key)) errors.push(label + ":missing-field:" + key);
};
const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const nullableString = (value: unknown): boolean => value === null || typeof value === "string";
const dateString = (value: unknown): boolean => typeof value === "string" && Number.isFinite(Date.parse(value));
const count = (value: unknown): value is number => Number.isSafeInteger(value) && typeof value === "number" && value >= 0;
const boolean = (value: unknown): value is boolean => typeof value === "boolean";
const status = (value: unknown): boolean => value === "consistent" || value === "inconsistent" || value === "unverified";
const matchStatus = (value: unknown): boolean => ["matched","mismatch","duplicate","orphan","unverified"].includes(String(value));
function validateRef(value: unknown, label: string, errors: string[]): Record<string, unknown> {
  const r = record(value);
  exactKeys(r, JSON_REF_KEYS, label, errors);
  if (r.source !== "agent_event" && r.source !== "workspace_audit") errors.push(label + ":source");
  if (!nonEmpty(r.id)) errors.push(label + ":id");
  for (const key of ["decisionId","actorId","actorType","agentId","action","entityType","entityId","createdAt"]) {
    if (!nullableString(r[key])) errors.push(label + ":" + key);
  }
  if (r.createdAt !== null && !dateString(r.createdAt)) errors.push(label + ":createdAt-format");
  if (!matchStatus(r.matchStatus)) errors.push(label + ":matchStatus");
  return r;
}
export function validateCooEvidenceJsonStructure(value: unknown, manifest?: unknown): CooEvidenceStructureValidation {
  const errors: string[] = [];
  const p = record(value);
  exactKeys(p, JSON_TOP_KEYS, "payload", errors);
  if (p.schemaVersion !== 1) errors.push("payload:schemaVersion");
  if (!nonEmpty(p.runId)) errors.push("payload:runId");
  if (!dateString(p.exportedAt)) errors.push("payload:exportedAt");
  if (!status(p.inventoryStatus)) errors.push("payload:inventoryStatus");
  for (const key of ["coverageTruncated","orphanEvidenceTruncated","exportTruncated"]) if (!boolean(p[key])) errors.push("payload:" + key);
  for (const key of ["decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence"]) if (!count(p[key])) errors.push("payload:" + key);
  if (!Array.isArray(p.decisions)) errors.push("payload:decisions");
  if (!Array.isArray(p.orphanEvents)) errors.push("payload:orphanEvents");
  if (!Array.isArray(p.orphanAuditRows)) errors.push("payload:orphanAuditRows");
  const decisions = Array.isArray(p.decisions) ? p.decisions : [];
  const events = Array.isArray(p.orphanEvents) ? p.orphanEvents : [];
  const audits = Array.isArray(p.orphanAuditRows) ? p.orphanAuditRows : [];
  if (count(p.decisionCount) && p.decisionCount !== decisions.length) errors.push("payload:decisionCount-mismatch");
  let decided = 0, eventRefs = events.length, auditRefs = audits.length;
  decisions.forEach((value, index) => {
    const label = "decision[" + index + "]";
    const d = record(value);
    exactKeys(d, JSON_DECISION_KEYS, label, errors);
    if (!nonEmpty(d.decisionId)) errors.push(label + ":decisionId");
    if (typeof d.label !== "string") errors.push(label + ":label");
    if (!nonEmpty(d.decisionStatus)) errors.push(label + ":decisionStatus");
    if (d.decision !== null && typeof d.decision !== "string") errors.push(label + ":decision");
    if (!boolean(d.required)) errors.push(label + ":required");
    if (!nullableString(d.decidedBy)) errors.push(label + ":decidedBy");
    if (d.decidedAt !== null && !dateString(d.decidedAt)) errors.push(label + ":decidedAt");
    if (!nonEmpty(d.evidenceStatus)) errors.push(label + ":evidenceStatus");
    if (!Array.isArray(d.evidence)) errors.push(label + ":evidence");
    if (!boolean(d.evidenceTruncated)) errors.push(label + ":evidenceTruncated");
    if (d.decisionStatus === "approved" || d.decisionStatus === "rejected") decided += 1;
    const refs = Array.isArray(d.evidence) ? d.evidence : [];
    refs.forEach((r, refIndex) => {
      const validated = validateRef(r, label + ".evidence[" + refIndex + "]", errors);
      if (validated.source === "agent_event") eventRefs += 1;
      else if (validated.source === "workspace_audit") auditRefs += 1;
    });
  });
  events.forEach((value, index) => { const validated = validateRef(value, "orphanEvents[" + index + "]", errors); if (validated.source !== "agent_event") errors.push("orphanEvents[" + index + "]:source-mismatch"); });
  audits.forEach((value, index) => { const validated = validateRef(value, "orphanAuditRows[" + index + "]", errors); if (validated.source !== "workspace_audit") errors.push("orphanAuditRows[" + index + "]:source-mismatch"); });
  if (count(p.decidedCount) && p.decidedCount !== decided) errors.push("payload:decidedCount-mismatch");
  if (count(p.totalEventEvidence) && p.totalEventEvidence < eventRefs) errors.push("payload:totalEventEvidence-underflow");
  if (count(p.totalAuditEvidence) && p.totalAuditEvidence < auditRefs) errors.push("payload:totalAuditEvidence-underflow");
  if (manifest !== undefined) { const m = record(manifest); compareMetadata(p, m, errors, "payload"); const validation = validateCooEvidenceManifestStructure(manifest); errors.push(...validation.errors); if (m.format !== "json") errors.push("manifest:format-json-required"); }
  return { valid: errors.length === 0, errors };
}
export function parseCooEvidenceCsv(text: string): { rows: string[][]; errors: string[] } {
  const rows: string[][] = [];
  const errors: string[] = [];
  let row: string[] = [], field = "", quoted = false, afterQuote = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; }
        else { quoted = false; afterQuote = true; }
      } else field += ch;
      continue;
    }
    if (afterQuote) {
      if (ch === ",") { row.push(field); field = ""; afterQuote = false; }
      else if (ch === "\r" || ch === "\n") {
        row.push(field); rows.push(row); row = []; field = ""; afterQuote = false;
        if (ch === "\r" && text[i + 1] === "\n") i += 1;
      } else errors.push("csv:characters-after-quote");
      continue;
    }
    if (ch === '"') {
      if (field.length !== 0) errors.push("csv:quote-in-unquoted-field");
      else quoted = true;
    } else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\r" || ch === "\n") {
      row.push(field); rows.push(row); row = []; field = "";
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
    } else field += ch;
  }
  if (quoted) errors.push("csv:unterminated-quote");
  else if (row.length || field.length || afterQuote) { row.push(field); rows.push(row); }
  if (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") rows.pop();
  if (!rows.length) errors.push("csv:empty");
  return { rows, errors };
}
export function validateCooEvidenceCsvStructure(text: string, manifest?: unknown): CooEvidenceStructureValidation {
  const parsed = parseCooEvidenceCsv(text), errors = [...parsed.errors];
  if (!parsed.rows.length) return { valid: false, errors };
  const headers = parsed.rows[0];
  if (headers.length !== COO_EVIDENCE_STRUCTURE_CSV_HEADERS.length || headers.some((header, index) => header !== COO_EVIDENCE_STRUCTURE_CSV_HEADERS[index])) errors.push("csv:header-mismatch");
  const expected = COO_EVIDENCE_STRUCTURE_CSV_HEADERS.length, dataRows = parsed.rows.slice(1);
  let runId: string | null = null, exportedAt: string | null = null;
  const decisionIds = new Set<string>(), decidedIds = new Set<string>();
  let eventCount = 0, auditCount = 0;
  for (const [index, values] of dataRows.entries()) {
    const label = "csv:row-" + (index + 2);
    if (values.length !== expected) { errors.push(label + ":column-count"); continue; }
    if (values[0] !== "1") errors.push(label + ":schemaVersion");
    if (!nonEmpty(values[1])) errors.push(label + ":runId");
    else if (runId === null) runId = values[1];
    else if (runId !== values[1]) errors.push(label + ":runId-mismatch");
    if (!dateString(values[2])) errors.push(label + ":exportedAt");
    else if (exportedAt === null) exportedAt = values[2];
    else if (exportedAt !== values[2]) errors.push(label + ":exportedAt-mismatch");
    if (!status(values[3])) errors.push(label + ":inventoryStatus");
    for (const column of [4,5,6]) if (values[column] !== "true" && values[column] !== "false") errors.push(label + ":boolean-column-" + column);
    if (values[9] !== "" && !["pending","approved","rejected","orphan"].includes(values[9])) errors.push(label + ":decisionStatus");
    if (values[11] !== "" && values[11] !== "true" && values[11] !== "false") errors.push(label + ":required");
    if (values[14] !== "" && !["agent_event","workspace_audit"].includes(values[14])) errors.push(label + ":evidenceSource");
    if (values[22] !== "" && !dateString(values[22])) errors.push(label + ":evidenceCreatedAt");
    if (values[23] !== "" && !matchStatus(values[23])) errors.push(label + ":evidenceMatchStatus");
    if (values[24] !== "" && values[24] !== "true" && values[24] !== "false") errors.push(label + ":evidenceTruncated");
    for (const cell of values) if (/^[\\uFEFF\\u0000-\\u001f\\u007f]|^\\s*[=+\\-@]/.test(cell) && !cell.startsWith("'")) errors.push(label + ":formula-risk");
    const id = values[7], decisionStatus = values[9], source = values[14];
    if (id && decisionStatus !== "orphan") decisionIds.add(id);
    if (id && (decisionStatus === "approved" || decisionStatus === "rejected")) decidedIds.add(id);
    if (source === "agent_event") eventCount += 1;
    if (source === "workspace_audit") auditCount += 1;
  }
  if (manifest !== undefined) {
    const m = record(manifest), actual: Record<string, unknown> = {
      runId: runId ?? m.runId, exportedAt: exportedAt ?? m.exportedAt, inventoryStatus: dataRows[0]?.[3] ?? m.inventoryStatus,
      coverageTruncated: dataRows[0]?.[4] === "true" || dataRows.length === 0 && m.coverageTruncated === true,
      orphanEvidenceTruncated: dataRows[0]?.[5] === "true" || dataRows.length === 0 && m.orphanEvidenceTruncated === true,
      exportTruncated: dataRows[0]?.[6] === "true" || dataRows.length === 0 && m.exportTruncated === true,
      decisionCount: decisionIds.size, decidedCount: decidedIds.size, totalEventEvidence: m.totalEventEvidence, totalAuditEvidence: m.totalAuditEvidence,
    };
    compareMetadata(actual, m, errors, "csv");
    const validation = validateCooEvidenceManifestStructure(manifest); errors.push(...validation.errors);
    if (m.format !== "csv") errors.push("manifest:format-csv-required");
    if (m.exportTruncated === true) {
      if (eventCount > (count(m.totalEventEvidence) ? m.totalEventEvidence : 0)) errors.push("csv:event-count-overflow");
      if (auditCount > (count(m.totalAuditEvidence) ? m.totalAuditEvidence : 0)) errors.push("csv:audit-count-overflow");
    } else {
      if (eventCount !== m.totalEventEvidence) errors.push("csv:event-count-mismatch");
      if (auditCount !== m.totalAuditEvidence) errors.push("csv:audit-count-mismatch");
    }
  }
  return { valid: errors.length === 0, errors };
}
