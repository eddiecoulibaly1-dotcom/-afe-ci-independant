export type RetryAuditScanSource = "intents" | "related_events" | "missions";

export type RetryAuditScanCounts = {
  intents: number;
  relatedEvents: number;
  missions: number;
};

export const RETRY_AUDIT_SCAN_LIMITS: RetryAuditScanCounts = {
  intents: 250,
  relatedEvents: 1000,
  missions: 500,
};

export function detectRetryAuditScanTruncation(
  counts: RetryAuditScanCounts,
  limits: RetryAuditScanCounts = RETRY_AUDIT_SCAN_LIMITS,
): { incomplete: boolean; sources: RetryAuditScanSource[] } {
  const sources: RetryAuditScanSource[] = [];
  if (counts.intents >= limits.intents) sources.push("intents");
  if (counts.relatedEvents >= limits.relatedEvents) sources.push("related_events");
  if (counts.missions >= limits.missions) sources.push("missions");
  return { incomplete: sources.length > 0, sources };
}
