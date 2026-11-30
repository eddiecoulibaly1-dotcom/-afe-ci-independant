import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_RETRY_AUDIT_SCAN_QUERY_BUDGET,
  RetryAuditScanQueryBudget,
  RetryAuditScanQueryBudgetExceeded,
} from "../src/autonomous-agents/retry-audit-scan-query-budget.js";
import { fetchBoundedPages } from "../src/autonomous-agents/retry-audit-scan-pagination.js";

test("E14.18: query budget validates a positive safe limit", () => {
  assert.equal(DEFAULT_RETRY_AUDIT_SCAN_QUERY_BUDGET, 75);
  assert.throws(() => new RetryAuditScanQueryBudget(0), /budget/);
  assert.throws(() => new RetryAuditScanQueryBudget(Number.MAX_SAFE_INTEGER + 1), /budget/);
});

test("E14.18: query counters are bounded and source-specific", () => {
  const budget = new RetryAuditScanQueryBudget(3);
  budget.consume("intents");
  budget.consume("related_events");
  budget.consume("missions");
  assert.deepEqual(budget.snapshot(), {
    total: 3,
    limit: 3,
    bySource: { intents: 1, related_events: 1, missions: 1 },
  });
  assert.throws(() => budget.consume("missions"), (error: unknown) => {
    assert.ok(error instanceof RetryAuditScanQueryBudgetExceeded);
    assert.equal(error.source, "missions");
    return true;
  });
  assert.equal(budget.snapshot().total, 3);
});

test("E14.18: budget is shared across paginated sources and exhaustion stops further fetches", async () => {
  const budget = new RetryAuditScanQueryBudget(3);
  const calls: string[] = [];
  const fetchPage = async (source: "intents" | "related_events" | "missions", offset: number, limit: number) => {
    budget.consume(source);
    calls.push(source + ":" + offset + ":" + limit);
    return Array.from({ length: limit }, (_, index) => offset + index);
  };

  const intents = await fetchBoundedPages((offset, limit) => fetchPage("intents", offset, limit), { pageSize: 2, maxRows: 4 });
  assert.equal(intents.complete, true);
  assert.equal(intents.pages, 2);

  const related = await fetchBoundedPages((offset, limit) => fetchPage("related_events", offset, limit), { pageSize: 2, maxRows: 2 });
  assert.equal(related.complete, false);
  assert.equal(related.truncated, true);
  assert.throws(
    () => budget.consume("missions"),
    (error: unknown) => error instanceof RetryAuditScanQueryBudgetExceeded && error.source === "missions",
  );
  assert.deepEqual(calls, ["intents:0:2", "intents:2:2", "related_events:0:2"]);
  assert.equal(budget.snapshot().total, 3);
});
