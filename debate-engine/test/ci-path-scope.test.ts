import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/debate-engine-ci.yml", import.meta.url)),
  "utf8"
);

function section(start: string, end: string): string {
  const from = workflow.indexOf(start);
  const to = workflow.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, "workflow trigger section must exist");
  return workflow.slice(from, to);
}

const excludedPaths = [
  "debate-engine/src/coo-*",
  "debate-engine/src/autonomous-agents/review.ts",
  "debate-engine/test/autonomous-mission-review.test.ts",
  "debate-engine/src/mission-coordination.ts",
  "debate-engine/test/coo-*.test.ts",
  "debate-engine/test/mission-coordination.test.ts",
  "debate-engine/docs/COO_*.md",
  "debate-engine/supabase/migrations/*coo*",
  "debate-engine/src/coo-*.tsx",
  "debate-engine/src/autonomous-organization.ts",
  "debate-engine/src/organizational-maturity.ts",
  "debate-engine/src/strategic-governance.ts",
  "debate-engine/test/autonomous-agent-*.test.ts",
  "debate-engine/test/autonomous-mission-*.test.ts",
  "debate-engine/docs/AFE_CI_COO_*.md",
  "debate-engine/docs/AFE_CI_AUTONOMOUS_ORGANIZATION_*.md",
  "debate-engine/supabase/migrations/*_coo_*.sql",
  "debate-engine/supabase/migrations/*autonomous_agents*.sql"
];

for (const [name, start, end] of [
  ["push", "  push:", "  pull_request:"],
  ["pull_request", "  pull_request:", "  workflow_dispatch:"]
] as const) {
  test(`Debate Engine ${name} trigger has the complete isolated path scope`, () => {
    const trigger = section(start, end);
    assert.ok(trigger.includes('"debate-engine/**"'), "Debate Engine path scope must be present");
    assert.ok(trigger.includes('".github/workflows/debate-engine-ci.yml"'), "workflow self-trigger must be present");
    for (const path of excludedPaths) {
      assert.ok(trigger.includes(`"!${path}"`), `missing exclusion for ${path}`);
    }
  });
}

test("manual Debate Engine workflow dispatch remains available", () => {
  assert.ok(workflow.includes("workflow_dispatch:"), "manual dispatch must remain enabled");
});
