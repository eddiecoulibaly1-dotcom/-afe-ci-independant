import test from "node:test";
import assert from "node:assert/strict";
import { cooReportCapabilities } from "../src/coo-permissions.js";

test("E14.51: COO report role matrix is least-privilege and workspace-scoped", () => {
  assert.deepEqual(cooReportCapabilities("owner"), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("admin"), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("editor", true), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("editor", false), { readReports: true, generateReports: false });
  assert.deepEqual(cooReportCapabilities("viewer", true), { readReports: true, generateReports: false });
  assert.deepEqual(cooReportCapabilities(null, true), { readReports: false, generateReports: false });
});
