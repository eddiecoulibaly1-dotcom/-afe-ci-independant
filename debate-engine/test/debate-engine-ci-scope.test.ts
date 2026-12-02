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

test("Debate Engine push CI is limited to Debate Engine files and its own workflow", () => {
  const push = section("  push:", "  pull_request:");
  assert.match(push, /paths:\s*-\s*"debate-engine\/\*\*"/);
  assert.match(push, /"\.github\/workflows\/debate-engine-ci\.yml"/);
  assert.doesNotMatch(push, /index\.html|ferme-core\.js|sw\.js|manifest\.webmanifest|icon-.*\.png|README\.md|afe-ci-ferme-boutique|tests\/\*\*/);
});

test("Debate Engine pull-request CI is limited to Debate Engine files and its own workflow", () => {
  const pull = section("  pull_request:", "  workflow_dispatch:");
  assert.match(pull, /paths:\s*-\s*"debate-engine\/\*\*"/);
  assert.match(pull, /"\.github\/workflows\/debate-engine-ci\.yml"/);
  assert.doesNotMatch(pull, /index\.html|ferme-core\.js|sw\.js|manifest\.webmanifest|icon-.*\.png|README\.md|afe-ci-ferme-boutique|tests\/\*\*/);
});

test("manual Debate Engine workflow dispatch remains available", () => {
  assert.match(workflow, /workflow_dispatch:/);
});
test("Debate Engine triggers explicitly exclude COO-only files sharing the monorepo folder", () => {
  for (const trigger of [section("  push:", "  pull_request:"), section("  pull_request:", "  workflow_dispatch:")]) {
    for (const path of [
      "debate-engine/src/coo-*",
      "debate-engine/src/autonomous-agents/**",
      "debate-engine/src/mission-coordination.ts",
      "debate-engine/test/coo-*.test.ts",
      "debate-engine/test/mission-coordination.test.ts",
      "debate-engine/docs/COO_*.md",
      "debate-engine/supabase/migrations/*coo*"
    ]) assert.ok(trigger.includes(`"!${path}"`), `missing exclusion for ${path}`);
  }
});
