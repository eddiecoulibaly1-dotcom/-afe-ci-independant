import test from "node:test";
import assert from "node:assert/strict";
import { detectRetryAuditScanTruncation, RETRY_AUDIT_SCAN_LIMITS } from "../src/autonomous-agents/retry-audit-scan-completeness.js";

test("E14.17: scans below each hard cap are considered complete", () => {
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 249, relatedEvents: 999, missions: 499 }),
    { incomplete: false, sources: [] },
  );
});

test("E14.17: hitting the intent limit marks scan incomplete", () => {
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 250, relatedEvents: 0, missions: 0 }),
    { incomplete: true, sources: ["intents"] },
  );
});

test("E14.17: hitting related-event or mission limits marks scan incomplete", () => {
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 12, relatedEvents: 1000, missions: 0 }),
    { incomplete: true, sources: ["related_events"] },
  );
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 12, relatedEvents: 24, missions: 500 }),
    { incomplete: true, sources: ["missions"] },
  );
});

test("E14.17: multiple reached limits are reported in stable order", () => {
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 250, relatedEvents: 1000, missions: 500 }),
    { incomplete: true, sources: ["intents", "related_events", "missions"] },
  );
});

test("E14.17: production scan bounds remain explicit and nonzero", () => {
  assert.deepEqual(RETRY_AUDIT_SCAN_LIMITS, { intents: 250, relatedEvents: 1000, missions: 500 });
});
