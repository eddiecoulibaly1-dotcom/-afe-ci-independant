export type CooDecisionAuditEvidenceMatch = "matched" | "mismatch" | "duplicate" | "orphan" | "unverified";
export type CooDecisionAuditEvidenceSource = "agent_event" | "workspace_audit";
export type CooDecisionAuditEvidenceRef = {
  source: CooDecisionAuditEvidenceSource;
  id: string;
  decisionId: string | null;
  actorId: string | null;
  actorType?: string | null;
  agentId?: string | null;
  action?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  createdAt: string | null;
  matchStatus: CooDecisionAuditEvidenceMatch;
};
export type CooDecisionAuditEvidenceDecision = {
  decisionId: string;
  label: string;
  decisionStatus: string;
  decision: string | null;
  required: boolean;
  decidedBy: string | null;
  decidedAt: string | null;
  status: "pending" | "complete" | "missing_event" | "missing_audit" | "missing_both" | "duplicate_event" | "duplicate_audit" | "duplicate_both" | "mismatch" | "unverified";
  eventCount: number;
  auditCount: number;
  events: CooDecisionAuditEvidenceRef[];
  auditRows: CooDecisionAuditEvidenceRef[];
  evidenceTruncated: boolean;
};
export type CooDecisionAuditEvidenceInventory = {
  status: "consistent" | "inconsistent" | "unverified";
  coverageTruncated: boolean;
  decisionCount: number;
  decidedCount: number;
  totalEventEvidence: number;
  totalAuditEvidence: number;
  orphanEvents: CooDecisionAuditEvidenceRef[];
  orphanAuditRows: CooDecisionAuditEvidenceRef[];
  orphanEvidenceTruncated: boolean;
  decisions: CooDecisionAuditEvidenceDecision[];
};
type IntegrityIssue = { code?: unknown; message?: unknown; severity?: unknown };
const MAX_PER_SOURCE_PER_DECISION = 10;
const MAX_ORPHANS = 25;
const decidedStatus = (status: unknown) => status === "approved" || status === "rejected";
const text = (value: unknown): string | null => typeof value === "string" && value.length ? value : null;
const issueCodesForDecision = (issues: IntegrityIssue[], decisionId: string) =>
  issues.filter(issue => typeof issue?.message === "string" && issue.message.includes(decisionId)).map(issue => String(issue.code ?? ""));
function evidenceRef(source: CooDecisionAuditEvidenceSource, row: any, decisionId: string | null, matchStatus: CooDecisionAuditEvidenceMatch): CooDecisionAuditEvidenceRef {
  return source === "agent_event" ? {
    source, id: String(row.id ?? "unknown"), decisionId, actorId: text(row.actor_id), actorType: text(row.actor_type),
    agentId: text(row.agent_id), createdAt: text(row.created_at), matchStatus
  } : {
    source, id: String(row.id ?? "unknown"), decisionId, actorId: text(row.actor_id), action: text(row.action),
    entityType: text(row.entity_type), entityId: text(row.entity_id), createdAt: text(row.created_at), matchStatus
  };
}
function eventMismatch(codes: string[]) { return codes.some(code => code.startsWith("decision_audit_event_") && !code.endsWith("_duplicate") && !code.endsWith("_missing") && !code.endsWith("_orphan") && !code.endsWith("_coverage_truncated")); }
function auditMismatch(codes: string[]) { return codes.some(code => code.startsWith("decision_audit_record_") && !code.endsWith("_duplicate") && !code.endsWith("_missing") && !code.endsWith("_orphan") && !code.endsWith("_coverage_truncated")); }
export function buildCooDecisionAuditEvidenceInventory(
  runId: string,
  entries: unknown,
  events: unknown,
  auditRows: unknown,
  integrity: { status?: string; issues?: unknown },
  coverageTruncated = false
): CooDecisionAuditEvidenceInventory {
  const register = Array.isArray(entries) ? entries as any[] : [];
  const allIssues = Array.isArray(integrity?.issues) ? integrity.issues as IntegrityIssue[] : [];
  const runEvents = (Array.isArray(events) ? events as any[] : []).filter(event =>
    event?.event_type === "coo.orchestration.dg_decision" && event?.payload?.cooRunId === runId
  );
  const runAuditRows = (Array.isArray(auditRows) ? auditRows as any[] : []).filter(row =>
    row?.action === "coo.orchestration.dg_decision" && row?.entity_type === "coo_run" && row?.entity_id === runId
  );
  const eventDecisionId = (row: any) => text(row?.payload?.decisionId);
  const auditDecisionId = (row: any) => text(row?.details?.decisionId);
  const orphanEvents = runEvents.filter(row => {
    const id = eventDecisionId(row), entry = register.find(item => item?.id === id);
    return !entry || entry.status === "pending";
  });
  const orphanAuditRows = runAuditRows.filter(row => {
    const id = auditDecisionId(row), entry = register.find(item => item?.id === id);
    return !entry || entry.status === "pending";
  });
  const decisions = register.map(entry => {
    const decisionId = String(entry?.id ?? "unknown");
    const isDecided = decidedStatus(entry?.status);
    const eventMatches = isDecided ? runEvents.filter(row => eventDecisionId(row) === decisionId) : [];
    const auditMatches = isDecided ? runAuditRows.filter(row => auditDecisionId(row) === decisionId) : [];
    const codes = issueCodesForDecision(allIssues, decisionId);
    const hasEventMismatch = eventMismatch(codes);
    const hasAuditMismatch = auditMismatch(codes);
    const hasPairMismatch = codes.includes("decision_audit_timestamp_pair_mismatch");
    const duplicateEvent = eventMatches.length > 1;
    const duplicateAudit = auditMatches.length > 1;
    const eventStatus: CooDecisionAuditEvidenceMatch = duplicateEvent ? "duplicate" : hasEventMismatch || hasPairMismatch ? "mismatch" : coverageTruncated ? "unverified" : "matched";
    const auditStatus: CooDecisionAuditEvidenceMatch = duplicateAudit ? "duplicate" : hasAuditMismatch || hasPairMismatch ? "mismatch" : coverageTruncated ? "unverified" : "matched";
    const eventRefs = eventMatches.map(row => evidenceRef("agent_event", row, decisionId, eventStatus));
    const auditRefs = auditMatches.map(row => evidenceRef("workspace_audit", row, decisionId, auditStatus));
    let status: CooDecisionAuditEvidenceDecision["status"] = "pending";
    if (isDecided) {
      if (duplicateEvent && duplicateAudit) status = "duplicate_both";
      else if (duplicateEvent) status = "duplicate_event";
      else if (duplicateAudit) status = "duplicate_audit";
      else if (hasEventMismatch || hasAuditMismatch || hasPairMismatch) status = "mismatch";
      else if (coverageTruncated) status = "unverified";
      else if (!eventMatches.length && !auditMatches.length) status = "missing_both";
      else if (!eventMatches.length) status = "missing_event";
      else if (!auditMatches.length) status = "missing_audit";
      else status = "complete";
    }
    return {
      decisionId, label: String(entry?.label ?? ""), decisionStatus: String(entry?.status ?? "invalid"),
      decision: text(entry?.decision), required: Boolean(entry?.required), decidedBy: text(entry?.decidedBy),
      decidedAt: text(entry?.decidedAt), status, eventCount: eventMatches.length, auditCount: auditMatches.length,
      events: eventRefs.slice(0, MAX_PER_SOURCE_PER_DECISION), auditRows: auditRefs.slice(0, MAX_PER_SOURCE_PER_DECISION),
      evidenceTruncated: eventMatches.length > MAX_PER_SOURCE_PER_DECISION || auditMatches.length > MAX_PER_SOURCE_PER_DECISION
    };
  });
  const orphanEventRefs = orphanEvents.map(row => evidenceRef("agent_event", row, eventDecisionId(row), "orphan"));
  const orphanAuditRefs = orphanAuditRows.map(row => evidenceRef("workspace_audit", row, auditDecisionId(row), "orphan"));
  const definiteIssue = decisions.some(item => ["missing_event","missing_audit","missing_both","duplicate_event","duplicate_audit","duplicate_both","mismatch"].includes(item.status)) || orphanEventRefs.length > 0 || orphanAuditRefs.length > 0 || integrity?.status === "inconsistent";
  const status = definiteIssue ? "inconsistent" : coverageTruncated || integrity?.status === "unverified" ? "unverified" : "consistent";
  return {
    status, coverageTruncated, decisionCount: decisions.length, decidedCount: decisions.filter(item => decidedStatus(item.decisionStatus)).length,
    totalEventEvidence: runEvents.length, totalAuditEvidence: runAuditRows.length,
    orphanEvents: orphanEventRefs.slice(0, MAX_ORPHANS), orphanAuditRows: orphanAuditRefs.slice(0, MAX_ORPHANS),
    orphanEvidenceTruncated: orphanEventRefs.length > MAX_ORPHANS || orphanAuditRefs.length > MAX_ORPHANS,
    decisions
  };
}
