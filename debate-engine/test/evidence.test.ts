import assert from "node:assert/strict";
import test from "node:test";
import { auditClaims } from "../src/evidence.js";

test("a declared reference is unverified, never automatically supported", () => {
  const audit = auditClaims([{
    id: "claim-1", statement: "A factual assertion", type: "fact",
    confidence: 0.95, evidenceRequired: true, evidenceRefs: ["https://example.org/report"]
  }]);
  assert.equal(audit.records[0]?.status, "unverified");
  assert.equal(audit.records[0]?.confidence, 0);
  assert.equal(audit.blocking, true);
  assert.deepEqual(audit.unsupportedHighImpactClaims, ["claim-1"]);
});

test("blank references are unsupported after trimming", () => {
  const audit = auditClaims([{
    id: "claim-2", statement: "Another factual assertion", type: "fact",
    confidence: 0.8, evidenceRequired: true, evidenceRefs: ["  ", ""]
  }]);
  assert.equal(audit.records[0]?.status, "unsupported");
  assert.deepEqual(audit.records[0]?.evidenceRefs, []);
  assert.equal(audit.blocking, true);
});

test("opinions and claims explicitly exempt from evidence remain not_required", () => {
  const audit = auditClaims([
    { id: "opinion", statement: "Preference", type: "opinion", confidence: 0.7, evidenceRequired: true },
    { id: "exempt", statement: "Definition", type: "fact", confidence: 0.8, evidenceRequired: false }
  ]);
  assert.deepEqual(audit.records.map((record) => record.status), ["not_required", "not_required"]);
  assert.equal(audit.blocking, false);
  assert.equal(audit.confidence, 0);
});

test("unverified claims do not inflate evidence confidence", () => {
  const audit = auditClaims([{
    id: "claim-3", statement: "Claim with an unchecked source", type: "hypothesis",
    confidence: 0.99, evidenceRequired: true, evidenceRefs: ["https://example.org"]
  }]);
  assert.equal(audit.confidence, 0);
  assert.match(audit.nextTests[0] ?? "", /Examiner les sources/);
});
