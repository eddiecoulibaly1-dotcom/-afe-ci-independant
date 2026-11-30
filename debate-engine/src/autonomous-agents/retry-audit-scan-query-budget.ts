export type RetryAuditQuerySource = "intents" | "related_events" | "missions";

export type RetryAuditQueryBudgetSnapshot = {
  total: number;
  limit: number;
  bySource: Record<RetryAuditQuerySource, number>;
};

export const DEFAULT_RETRY_AUDIT_SCAN_QUERY_BUDGET = 75;

export class RetryAuditScanQueryBudgetExceeded extends Error {
  readonly source: RetryAuditQuerySource;

  constructor(source: RetryAuditQuerySource) {
    super("Retry audit scan query budget exceeded.");
    this.name = "RetryAuditScanQueryBudgetExceeded";
    this.source = source;
  }
}

export class RetryAuditScanQueryBudget {
  private total = 0;
  private readonly bySource: Record<RetryAuditQuerySource, number> = {
    intents: 0,
    related_events: 0,
    missions: 0,
  };
  readonly limit: number;

  constructor(limit = DEFAULT_RETRY_AUDIT_SCAN_QUERY_BUDGET) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new Error("Invalid retry audit query budget.");
    }
    this.limit = limit;
  }

  consume(source: RetryAuditQuerySource): void {
    if (this.total >= this.limit) {
      throw new RetryAuditScanQueryBudgetExceeded(source);
    }
    this.total += 1;
    this.bySource[source] += 1;
  }

  snapshot(): RetryAuditQueryBudgetSnapshot {
    return { total: this.total, limit: this.limit, bySource: { ...this.bySource } };
  }
}
