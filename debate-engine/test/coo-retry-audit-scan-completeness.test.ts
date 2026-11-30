import test from "node:test";
import assert from "node:assert/strict";
import { detectRetryAuditScanTruncation, RETRY_AUDIT_SCAN_LIMITS } from "../src/autonomous-agents/retry-audit-scan-completeness.js";

test("E14.16: scans below each hard cap are considered complete", () => {
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 49, relatedEvents: 249, missions: 99 }),
    { incomplete: false, sources: [] },
  );
});

test("E14.16: hitting the intent limit marks scan incomplete", () => {
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 50, relatedEvents: 0, missions: 0 }),
    { incomplete: true, sources: ["intents"] },
  );
});

test("E14.16: hitting related-event or mission limits marks scan incomplete", () => {
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 12, relatedEvents: 250, missions: 0 }),
    { incomplete: true, sources: ["related_events"] },
  );
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 12, relatedEvents: 24, missions: 100 }),
    { incomplete: true, sources: ["missions"] },
  );
});

test("E14.16: multiple reached limits are reported in stable order", () => {
  assert.deepEqual(
    detectRetryAuditScanTruncation({ intents: 50, relatedEvents: 250, missions: 100 }),
    { incomplete: true, sources: ["intents", "related_events", "missions"] },
  );
});

test("E14.16: production scan bounds remain explicit and nonzero", () => {
  assert.deepEqual(RETRY_AUDIT_SCAN_LIMITS, { intents: 50, relatedEvents: 250, missions: 100 });
});
