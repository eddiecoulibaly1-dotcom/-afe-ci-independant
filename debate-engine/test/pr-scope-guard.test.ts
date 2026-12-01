import test from "node:test";
import assert from "node:assert/strict";
import { findForbiddenDebateEnginePaths, isCooOwnedPath } from "../scripts/check-pr-scope.mjs";

test("Debate Engine PR scope guard rejects COO source, tests, migration, docs and workflow", () => {
  const changed = [
    "debate-engine/src/coo-platform.ts",
    "debate-engine/test/coo-platform.test.ts",
    "debate-engine/supabase/migrations/20261109153000_coo_dependency_execution_guard.sql",
    "supabase/migrations/20261126100000_afe_ci_coo_atomicity.sql",
    ".github/workflows/afe-ci-agent-checks.yml",
    "docs/organization/coordination-missions-et-reprise-workers.md",
    "debate-engine/src/mission-coordination.ts",
    "debate-engine/test/mission-coordination.test.ts"
  ];
  assert.deepEqual(findForbiddenDebateEnginePaths("feature/debate-engine-v2-1", changed), changed);
  assert.ok(changed.every(isCooOwnedPath));
});

test("scope guard blocks nested COO and organization paths plus expanded migration/workflow names", () => {
  const changed = [
    "debate-engine/src/coo/dispatch.ts",
    "debate-engine/test/coo/recovery.test.ts",
    "debate-engine/src/organization/mission-runner.ts",
    "debate-engine/test/organization/mission-runner.test.ts",
    "debate-engine/src/autonomous-organization/runtime.ts",
    "debate-engine/test/autonomous-organization/runtime.test.ts",
    "debate-engine/src/mission-dispatch/recovery.ts",
    "debate-engine/test/mission-dependency/graph.test.ts",
    ".github/workflows/coo-runtime-checks.yml",
    "debate-engine/supabase/migrations/20261201090000_autonomous_organization_audit.sql",
    "supabase/migrations/20261201100000_mission_coordination_recovery.sql"
  ];
  assert.deepEqual(findForbiddenDebateEnginePaths("feature/debate-engine-v2-1", changed), changed);
  assert.ok(changed.every(isCooOwnedPath));
});

test("Debate Engine files remain allowed in its reference branch PRs", () => {
  const changed = [
    "debate-engine/src/execution-lease.ts",
    "debate-engine/src/evidence.ts",
    "debate-engine/test/execution-lease.test.ts",
    "debate-engine/docs/ASYNC_DEBATE_EXECUTION_PLAN.md"
  ];
  assert.deepEqual(findForbiddenDebateEnginePaths("feature/debate-engine-v2-1", changed), []);
});

test("scope guard is inactive for PRs targeting other branches", () => {
  assert.deepEqual(findForbiddenDebateEnginePaths("main", ["debate-engine/src/coo-platform.ts"]), []);
});
