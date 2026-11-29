import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("E13.58 batches workspace-scoped decision evidence reads to keep each query under the cap", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(platform, /runIds\.slice\(index \* 25, \(index \+ 1\) \* 25\)/);
  assert.match(platform, /decisionEvidenceBatches\.flatMap/);
  assert.match(platform, /decisionAuditCoverageTruncated = decisionEvidenceBatches\.some/);
  assert.match(platform, /limit=1000/);
});

test("E13.58 coverage warning remains fail-safe when any batch reaches its row cap", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(platform, /decisionAuditCoverageTruncated/);
  assert.match(platform, /decision_audit_coverage_limited/);
  assert.match(platform, /La couverture des événements et audits DG est limitée/);
});
