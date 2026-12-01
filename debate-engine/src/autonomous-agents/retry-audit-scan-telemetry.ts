export type RetryAuditGapTelemetryFinding = {
  observedStatus: string;
  state: string;
};

export type RetryAuditGapTelemetrySummary = {
  count: number;
  missingMissionCount: number;
  divergedCount: number;
};

export function summarizeRetryAuditGapFindings(
  findings: readonly RetryAuditGapTelemetryFinding[],
): RetryAuditGapTelemetrySummary {
  return {
    count: findings.length,
    missingMissionCount: findings.filter(finding => finding.observedStatus === "missing").length,
    divergedCount: findings.filter(finding => finding.state === "diverged").length,
  };
}
