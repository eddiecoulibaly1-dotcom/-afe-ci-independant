import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canExportCooEvidence, isCooEvidenceExportFormat, cooEvidenceExportFilename } from "../src/coo-evidence-export-auth.js";

const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");

test("E13.64 server export policy allows owner, admin and editor only", () => {
  for (const role of ["owner", "admin", "editor"]) assert.equal(canExportCooEvidence(role), true, role);
  for (const role of ["viewer", "guest", "unknown", null, undefined, 1, { role: "owner" }]) assert.equal(canExportCooEvidence(role), false);
});

test("E13.64 export formats are strict and filenames are path-safe", () => {
  assert.equal(isCooEvidenceExportFormat("json"), true);
  assert.equal(isCooEvidenceExportFormat("csv"), true);
  for (const value of ["JSON", "xml", "", null, undefined, "../csv"]) assert.equal(isCooEvidenceExportFormat(value), false);
  assert.equal(cooEvidenceExportFilename("../run:1", "csv"), "coo-dg-evidence----run-1.csv");
});

test("E13.64 server endpoint gates by workspace editor role and scopes reads to workspace and run", () => {
  assert.match(platform, /evidence-export/);
  assert.match(platform, /requireAccess\(workspaceId, user, "editor"\)/);
  assert.match(platform, /afe_coo_runs\?id=eq\.[^\n]*workspace_id=eq\./);
  assert.match(platform, /afe_agent_events\?workspace_id=eq\.[^\n]*payload->>cooRunId=eq\./);
  assert.match(platform, /debate_workspace_audit\?workspace_id=eq\.[^\n]*entity_id=eq\./);
  assert.match(platform, /X-COO-Export-Manifest/);
  assert.match(platform, /buildCooDecisionAuditEvidenceExportManifest/);
});

test("E13.64 UI downloads from server endpoint and no longer embeds export payloads", () => {
  assert.match(platform, /orchestrations\/\"\+encodeURIComponent\(runId\)\+\"\/evidence-export/);
  assert.match(platform, /fetch\(url/);
  assert.doesNotMatch(platform, /data-coo-evidence-export-payload/);
  assert.match(platform, /canExportCooEvidence\(role\)/);
  assert.match(platform, /data-coo-evidence-verify/);
  assert.match(platform, /X-COO-Export-Manifest/);
  assert.match(platform, /manifestErrors/);
  assert.ok(platform.includes("subtle.digest"));
  assert.ok(platform.includes("manifest.byteLength"));
  assert.ok(platform.includes("manifest.sha256"));
});
