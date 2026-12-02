import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/debate-engine-ci.yml", import.meta.url)),
  "utf8"
);

test("Debate Engine push workflow never runs on the COO reference branch", () => {
  const pushSection = workflow.slice(workflow.indexOf("  push:"), workflow.indexOf("  pull_request:"));
  assert.ok(pushSection.length > 0, "push trigger must exist");
  assert.doesNotMatch(pushSection, /feature\/autonomous-organization-v1/);
  assert.doesNotMatch(pushSection, /feature\/e12-strategic-autonomy/);
});

test("Debate Engine pull-request filters exclude all COO-owned source families", () => {
  const required = [
    "!debate-engine/src/coo.ts",
    "!debate-engine/src/coo-*.ts",
    "!debate-engine/src/coo/**",
    "!debate-engine/src/organization.ts",
    "!debate-engine/src/organization/**",
    "!debate-engine/src/organization-*.ts",
    "!debate-engine/src/autonomous-organization.ts",
    "!debate-engine/src/autonomous-organization/**",
    "!debate-engine/src/autonomous-organization-*.ts",
    "!debate-engine/src/autonomous-agents*",
    "!debate-engine/src/autonomous-agents/**",
    "!debate-engine/src/mission-coordination/**",
    "!debate-engine/src/mission-coordination*",
    "!debate-engine/src/mission-dispatch/**",
    "!debate-engine/src/mission-dispatch*",
    "!debate-engine/src/mission-recovery/**",
    "!debate-engine/src/mission-recovery*",
    "!debate-engine/src/mission-dependency/**",
    "!debate-engine/src/mission-dependency*"
  ];
  for (const pattern of required) assert.ok(workflow.includes(`- "${pattern}"`), `missing source exclusion: ${pattern}`);
});

test("Debate Engine pull-request filters exclude COO tests, docs, scripts and migrations", () => {
  const required = [
    "!debate-engine/test/coo.test.ts",
    "!debate-engine/test/coo-*.test.ts",
    "!debate-engine/test/coo/**",
    "!debate-engine/test/organization.test.ts",
    "!debate-engine/test/organization/**",
    "!debate-engine/test/organization-*.test.ts",
    "!debate-engine/test/autonomous-organization/**",
    "!debate-engine/test/autonomous-organization*.test.ts",
    "!debate-engine/test/autonomous-*.test.ts",
    "!debate-engine/test/autonomous-agents/**",
    "!debate-engine/test/mission-coordination/**",
    "!debate-engine/test/mission-coordination*",
    "!debate-engine/test/mission-dispatch/**",
    "!debate-engine/test/mission-dispatch*",
    "!debate-engine/test/mission-recovery/**",
    "!debate-engine/test/mission-recovery*",
    "!debate-engine/test/mission-dependency/**",
    "!debate-engine/test/mission-dependency*",
    "!debate-engine/scripts/check-coo-pr-scope.mjs",
    "!debate-engine/docs/COO.md",
    "!debate-engine/docs/COO_*.md",
    "!debate-engine/docs/coo.md",
    "!debate-engine/docs/coo-*.md",
    "!debate-engine/docs/organization.md",
    "!debate-engine/docs/organization-*.md",
    "!debate-engine/docs/organization/**",
    "!debate-engine/supabase/migrations/*coo*.sql",
    "!debate-engine/supabase/migrations/*autonomous*.sql",
    "!debate-engine/supabase/migrations/*org*.sql",
    "!debate-engine/supabase/migrations/*mission*.sql"
  ];
  for (const pattern of required) assert.ok(workflow.includes(`- "${pattern}"`), `missing COO exclusion: ${pattern}`);
});

test("the integration PR still runs Debate Engine CI for its own workflow and scope test", () => {
  assert.ok(workflow.includes('"debate-engine/test/**"'));
  assert.ok(workflow.includes('".github/workflows/debate-engine-ci.yml"'));
  assert.ok(workflow.includes("- feature/autonomous-organization-v1"));
});
