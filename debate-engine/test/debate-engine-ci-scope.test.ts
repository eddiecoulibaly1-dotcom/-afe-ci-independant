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
  "debate-engine/supabase/migrations/*coo*"
];

for (const [name, start, end] of [
  ["push", "  push:", "  pull_request:"],
  ["pull_request", "  pull_request:", "  workflow_dispatch:"]
] as const) {
  test(`Debate Engine ${name} trigger excludes COO-only source and test paths`, () => {
    const trigger = section(start, end);
    assert.match(trigger, /"debate-engine\/\*\*"/);
    assert.match(trigger, /"\.github\/workflows\/debate-engine-ci\.yml"/);
    for (const path of excludedPaths) assert.ok(trigger.includes(`"!${path}"`), `missing exclusion for ${path}`);
  });
}

test("manual Debate Engine workflow dispatch remains available", () => {
  assert.match(workflow, /workflow_dispatch:/);
});


test("shared Debate Engine autonomous-agent modules remain inside CI scope", () => {
  const trigger = section("  pull_request:", "  workflow_dispatch:");
  assert.ok(trigger.includes('"debate-engine/**"'));
  assert.ok(!trigger.includes('"!debate-engine/src/autonomous-agents/**"'));
  assert.ok(!trigger.includes('"!debate-engine/src/autonomous-agents/orchestration.ts"'));
});
