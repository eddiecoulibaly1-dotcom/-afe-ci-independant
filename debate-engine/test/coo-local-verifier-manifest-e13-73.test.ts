import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyLocalCooEvidenceManifest } from "../src/coo-local-verifier-manifest-e13-73.js";
import { COO_HTML } from "../src/coo-platform.js";

const digest = "a".repeat(64);
const filename = "coo-dg-evidence-run-123-json.json";
const manifest = () => ({
  manifestVersion: 1,
  scope: "workspace-scoped-run-inventory",
  runId: "run-123",
  format: "json",
  filename,
  exportedAt: "2026-11-29T20:00:00.000Z",
  sha256: digest,
  byteLength: 128,
  inventoryStatus: "consistent",
  coverageTruncated: false,
  orphanEvidenceTruncated: false,
  exportTruncated: false,
  decisionCount: 2,
  decidedCount: 1,
  totalEventEvidence: 2,
  totalAuditEvidence: 2,
});

const validate = (m = manifest(), name = filename, sidecar = name + ".manifest.json", size = 128, hash = digest) =>
  verifyLocalCooEvidenceManifest(m, name, sidecar, size, hash);

test("E13.73 accepts a fully matching strict manifest and sidecar pair", () => {
  assert.deepEqual(validate(), []);
  assert.ok(validate({ ...manifest(), exportedAt: "2026-11-29T20:00:00Z" }).includes("manifest:exportedAt"));
});

test("E13.73 rejects missing and unexpected manifest keys", () => {
  const missing = manifest();
  delete (missing as any).runId;
  const errors = validate(missing);
  assert.ok(errors.includes("manifest:missing:runId"));
  const extra = { ...manifest(), secret: "must-not-be-accepted" };
  assert.ok(validate(extra).includes("manifest:unexpected:secret"));
});

test("E13.73 rejects unsafe names, path traversal and sidecar association drift", () => {
  assert.ok(validate(manifest(), "../report.json", "../report.json.manifest.json").includes("file:unsafe-name"));
  assert.ok(validate(manifest(), filename, "other.json.manifest.json").includes("manifest:sidecar-mismatch"));
  assert.ok(validate({ ...manifest(), filename: "folder/report.json" }, filename).includes("manifest:unsafe-filename"));
});

test("E13.73 rejects extension and format mismatch", () => {
  assert.ok(validate(manifest(), "report.csv", "report.csv.manifest.json").includes("manifest:filename-mismatch"));
  assert.ok(validate({ ...manifest(), format: "csv" }, filename).includes("manifest:extension-csv"));
});

test("E13.73 rejects digest, length and malformed hash inputs", () => {
  assert.ok(validate(manifest(), filename, filename + ".manifest.json", 127).includes("manifest:byteLength-mismatch"));
  assert.ok(validate(manifest(), filename, filename + ".manifest.json", 128, "b".repeat(64)).includes("manifest:sha256-mismatch"));
  assert.ok(validate({ ...manifest(), sha256: "bad" }).includes("manifest:sha256-format"));
  assert.ok(validate(manifest(), filename, filename + ".manifest.json", 128, "bad").includes("manifest:sha256-mismatch"));
});

test("E13.73 rejects non-canonical dates, invalid counters and truncation falsely marked consistent", () => {
  const invalid = { ...manifest(), exportedAt: "2026-11-29", decisionCount: -1 };
  const errors = validate(invalid);
  assert.ok(errors.includes("manifest:exportedAt"));
  assert.ok(errors.includes("manifest:decisionCount"));
  const overflow = validate({ ...manifest(), decisionCount: 2, decidedCount: 3 });
  assert.ok(overflow.includes("manifest:decidedCount-overflow"));
  const truncated = validate({ ...manifest(), coverageTruncated: true });
  assert.ok(truncated.includes("manifest:truncation-status"));
});

test("E13.73 browser wiring validates the sidecar pairing before raw reads and embeds the pure validator", () => {
  const source = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  const pairing = source.indexOf('manifestFile.name!==dataFile.name+".manifest.json"');
  const manifestRead = source.indexOf("manifestFile.arrayBuffer()", pairing);
  const dataRead = source.indexOf("dataFile.arrayBuffer()", pairing);
  assert.ok(pairing >= 0 && manifestRead > pairing && dataRead > pairing);
  assert.ok(source.includes("verifyLocalCooEvidenceManifest.toString()"));
  assert.ok(COO_HTML.includes("manifest:sidecar-mismatch"));
  assert.ok(COO_HTML.includes("cooVerifyManifest(manifest,dataFile.name,manifestFile.name,bytes.length,sha)"));
});
