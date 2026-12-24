import assert from "node:assert/strict";
import test from "node:test";
import { runDebateAgentStep } from "../src/engine.js";
import type { Debate } from "../src/types.js";

test("the Judge cannot run before the Red Team step is explicitly completed", async () => {
  let modelCalled = false;
  const debate = {
    question: "Test question",
    rounds: [{
      round: 1,
      architect: {},
      redTeam: { verdict: "challenge", attacks: [], unresolvedQuestions: [] },
      redTeamCompleted: false,
      judge: { decision: "" }
    }]
  } as unknown as Debate;

  await assert.rejects(
    runDebateAgentStep(debate, "judge", 1, (async () => {
      modelCalled = true;
      return {} as never;
    }) as never),
    /RED_TEAM_STEP_REQUIRED/
  );
  assert.equal(modelCalled, false, "the Judge provider must not be called before Red Team completion");
});

test("an explicitly completed Red Team step is not rejected by the sequencing guard", async () => {
  const debate = {
    question: "Test question",
    rounds: [{
      round: 1,
      architect: {},
      redTeam: { verdict: "challenge", attacks: [], unresolvedQuestions: [] },
      redTeamCompleted: true,
      judge: { decision: "already judged" }
    }]
  } as unknown as Debate;

  await assert.rejects(
    runDebateAgentStep(debate, "judge", 1, (async () => ({})) as never),
    /STEP_ALREADY_COMPLETED/
  );
});
