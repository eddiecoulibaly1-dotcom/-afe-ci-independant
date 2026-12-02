import test from "node:test";
import assert from "node:assert/strict";
import { findForbiddenCooPrPaths, isCooOwnedPath } from "../scripts/check-coo-pr-scope.mjs";

const COO_BASE = "feature/autonomous-organization-v1";
const INTEGRATION_CONTEXT = {
  prNumber: "245",
  headRef: "fix/ci-debate-engine-branch-scope-20261202-0407"
};

test("COO PR scope guard allows COO-owned source, tests, docs, migrations and its workflow", () => {
  const changed = [
    ".github/workflows/afe-ci-agent-checks.yml",
    "debate-engine/src/coo-platform.ts",
    "debate-engine/src/coo-observability.ts",
    "debate-engine/src/autonomous-agents/worker.ts",
    "debate-engine/src/mission-coordination.ts",
    "debate-engine/test/coo-observability.test.ts",
    "debate-engine/test/organization/governance.test.ts",
    "debate-engine/docs/COO_RUNTIME_LOGGING.md",
    "docs/organization/AFE_CI_APP_BOUNDARIES.md",
    "supabase/migrations/20261202090000_coo_observability.sql"
  ];
  assert.deepEqual(findForbiddenCooPrPaths(COO_BASE, changed), []);
  assert.ok(changed.every(isCooOwnedPath));
});

test("COO PR scope guard rejects Debate Engine and shared server/build paths", () => {
  const changed = [
    "debate-engine/src/server.ts",
    "debate-engine/src/engine.ts",
    "debate-engine/src/execution-recovery.ts",
    "debate-engine/src/evidence.ts",
    "debate-engine/test/execution-recovery.test.ts",
    "debate-engine/docs/DURABLE_EXECUTION_RECOVERY.md",
    "debate-engine/package.json",
    "debate-engine/package-lock.json",
    "debate-engine/vercel.json",
    ".github/workflows/debate-engine-ci.yml"
  ];
  assert.deepEqual(findForbiddenCooPrPaths(COO_BASE, changed), changed);
});

test("only PR #245 on its exact integration branch may change the workflow and its scope test", () => {
  const integrationPaths = [
    ".github/workflows/debate-engine-ci.yml",
    "debate-engine/test/debate-engine-ci-scope.test.ts"
  ];
  assert.deepEqual(findForbiddenCooPrPaths(COO_BASE, integrationPaths, INTEGRATION_CONTEXT), []);
  assert.deepEqual(findForbiddenCooPrPaths(COO_BASE, integrationPaths, { ...INTEGRATION_CONTEXT, prNumber: "246" }), integrationPaths);
  assert.deepEqual(findForbiddenCooPrPaths(COO_BASE, integrationPaths, { ...INTEGRATION_CONTEXT, headRef: "other-branch" }), integrationPaths);
  assert.deepEqual(
    findForbiddenCooPrPaths(COO_BASE, [...integrationPaths, "debate-engine/src/server.ts"], INTEGRATION_CONTEXT),
    ["debate-engine/src/server.ts"]
  );
});

test("scope guard only evaluates PRs targeting the COO reference branch", () => {
  assert.deepEqual(findForbiddenCooPrPaths("feature/debate-engine-v2-1", ["debate-engine/src/server.ts"]), []);
});

test("scope guard rejects an unclassified new path by default", () => {
  assert.deepEqual(
    findForbiddenCooPrPaths(COO_BASE, ["debate-engine/src/new-shared-module.ts"]),
    ["debate-engine/src/new-shared-module.ts"]
  );
});
