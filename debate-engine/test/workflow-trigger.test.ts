import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Debate Engine CI runs pull requests targeting its V2.1 reference branch", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/debate-engine-ci.yml", import.meta.url), "utf8");
  const pullRequest = workflow.match(/pull_request:\s*branches:\s*((?:\s+- [^\n]+\n?)+)/);
  assert.ok(pullRequest, "pull_request branch filter must exist");
  assert.match(pullRequest[1], /^\s+- feature\/debate-engine-v2-1\s*$/m);
});
