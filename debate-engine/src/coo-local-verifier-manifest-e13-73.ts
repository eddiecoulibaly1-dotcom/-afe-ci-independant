/**
 * Adversarial, pure validation for the local COO evidence sidecar manifest.
 * This function is serialized into the browser verifier; keep it dependency-free.
 */
const LOCAL_COO_EVIDENCE_MANIFEST_KEYS = [
  "manifestVersion", "scope", "runId", "format", "filename", "exportedAt",
  "sha256", "byteLength", "inventoryStatus", "coverageTruncated",
  "orphanEvidenceTruncated", "exportTruncated", "decisionCount", "decidedCount",
  "totalEventEvidence", "totalAuditEvidence"
];

export function verifyLocalCooEvidenceManifest(
  value: unknown,
  dataFilename: string,
  sidecarFilename: string,
  actualByteLength: number,
  digest: string
): string[] {
  const errors: string[] = [];
  const manifest = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const allowed = LOCAL_COO_EVIDENCE_MANIFEST_KEYS;
  for (const key of allowed) {
    if (!Object.prototype.hasOwnProperty.call(manifest, key)) errors.push("manifest:missing:" + key);
  }
  for (const key of Object.keys(manifest)) {
    if (!allowed.includes(key)) errors.push("manifest:unexpected:" + key);
  }

  const safeFilename = (name: unknown): name is string =>
    typeof name === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(name) &&
    !name.includes("..") &&
    !/[\\/\\u0000-\\u001f\\u007f]/.test(name);
  const nonEmpty = (v: unknown): v is string =>
    typeof v === "string" && v.trim().length > 0 && v.length <= 128 &&
    !/[\\u0000-\\u001f\\u007f]/.test(v);
  const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const flag = (v: unknown): v is boolean => typeof v === "boolean";
  const validIsoUtc = (v: unknown): boolean => {
    if (typeof v !== "string" || !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$/.test(v)) return false;
    const parsed = Date.parse(v);
    return Number.isFinite(parsed) && new Date(parsed).toISOString() === v;
  };

  if (manifest.manifestVersion !== 1) errors.push("manifest:version");
  if (manifest.scope !== "workspace-scoped-run-inventory") errors.push("manifest:scope");
  if (!nonEmpty(manifest.runId)) errors.push("manifest:runId");
  if (manifest.format !== "json" && manifest.format !== "csv") errors.push("manifest:format");
  if (!safeFilename(dataFilename)) errors.push("file:unsafe-name");
  if (!safeFilename(manifest.filename)) errors.push("manifest:unsafe-filename");
  if (manifest.filename !== dataFilename) errors.push("manifest:filename-mismatch");
  if (!safeFilename(sidecarFilename) || sidecarFilename !== dataFilename + ".manifest.json") {
    errors.push("manifest:sidecar-mismatch");
  }
  if (manifest.format === "json" && !dataFilename.endsWith(".json")) errors.push("manifest:extension-json");
  if (manifest.format === "csv" && !dataFilename.endsWith(".csv")) errors.push("manifest:extension-csv");
  if (!validIsoUtc(manifest.exportedAt)) errors.push("manifest:exportedAt");
  if (typeof manifest.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(manifest.sha256)) {
    errors.push("manifest:sha256-format");
  } else if (!/^[a-f0-9]{64}$/i.test(digest) || manifest.sha256.toLowerCase() !== digest.toLowerCase()) {
    errors.push("manifest:sha256-mismatch");
  }
  if (!count(manifest.byteLength) || manifest.byteLength === 0) errors.push("manifest:byteLength");
  else if (!Number.isSafeInteger(actualByteLength) || actualByteLength <= 0 || manifest.byteLength !== actualByteLength) {
    errors.push("manifest:byteLength-mismatch");
  }
  if (!["consistent", "inconsistent", "unverified"].includes(String(manifest.inventoryStatus))) {
    errors.push("manifest:inventoryStatus");
  }
  for (const key of ["coverageTruncated", "orphanEvidenceTruncated", "exportTruncated"]) {
    if (!flag(manifest[key])) errors.push("manifest:" + key);
  }
  for (const key of ["decisionCount", "decidedCount", "totalEventEvidence", "totalAuditEvidence"]) {
    if (!count(manifest[key])) errors.push("manifest:" + key);
  }
  if (count(manifest.decisionCount) && count(manifest.decidedCount) && manifest.decidedCount > manifest.decisionCount) {
    errors.push("manifest:decidedCount-overflow");
  }
  const anyTruncated = manifest.coverageTruncated === true ||
    manifest.orphanEvidenceTruncated === true || manifest.exportTruncated === true;
  if (anyTruncated && manifest.inventoryStatus === "consistent") errors.push("manifest:truncation-status");
  return errors;
}
