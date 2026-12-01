import test from "node:test";
import assert from "node:assert/strict";
import { cooReportCapabilities, resolveCooWorkspaceRole } from "../src/coo-permissions.js";

test("E14.51: COO report role matrix is least-privilege and workspace-scoped", () => {
  assert.deepEqual(cooReportCapabilities("owner"), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("admin"), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("editor", true), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("editor", false), { readReports: true, generateReports: false });
  assert.deepEqual(cooReportCapabilities("viewer", true), { readReports: true, generateReports: false });
  assert.deepEqual(cooReportCapabilities(null, true), { readReports: false, generateReports: false });
  for (const malformedRole of ["superadmin", "OWNER", "", "viewer-like"]) {
    assert.deepEqual(cooReportCapabilities(malformedRole as Parameters<typeof cooReportCapabilities>[0], true), { readReports: false, generateReports: false });
  }
});

test("E14.53: workspace role resolution grants owner precedence and rejects unknown member roles", () => {
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "workspace-owner", "viewer"), "owner");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "admin"), "admin");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "owner"), null, "member-row owner must not elevate a non-owner");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "workspace-owner", "viewer"), "owner", "workspace owner role is authoritative");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "editor"), "editor");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "viewer"), "viewer");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "outsider", null), null);
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "outsider", "superadmin"), null);
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "outsider", "OWNER"), null);
  assert.equal(resolveCooWorkspaceRole(null, "outsider", ""), null);
});
