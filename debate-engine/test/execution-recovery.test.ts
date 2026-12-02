import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hasDebateJournalProgressionGap, hasInvalidCompletedDebateStepSnapshots, restoreDebateSnapshotFromStepJournal, selectNextDebateExecutionStep } from "../src/execution-recovery.js";

const snapshot = (marker: string, status: "running" | "completed" | "converged" | "provisional" | "unresolved" = "running") => ({
  id: "debate-12345678",
  question: "Test recovery question",
  status,
  rounds: [],
  marker
});
const serverSource = readFileSync(fileURLToPath(new URL("../src/server.ts", import.meta.url)), "utf8");

const completed = (round_number: number, agent_role: string, created_at: string, debate: unknown) => ({
  round_number, agent_role, status: "completed", created_at, output_payload: { debate }
});

test("recovery restores the latest valid completed snapshot in journal order", () => {
  const initial = snapshot("initial");
  const first = snapshot("architect");
  const latest = snapshot("judge", "converged");
  const recovered = restoreDebateSnapshotFromStepJournal(initial, [
    completed(1, "judge", "2026-12-01T12:00:00.000Z", latest),
    completed(1, "architect", "2026-12-01T10:00:00.000Z", first),
    { round_number: 1, agent_role: "red_team", status: "failed", created_at: "2026-12-01T11:00:00.000Z", output_payload: { debate: snapshot("failed") } }
  ]);
  assert.deepEqual(recovered, latest);
});

test("unfinished, malformed, unknown-role or invalid-date records cannot overwrite recovery", () => {
  const initial = snapshot("saved");
  const recovered = restoreDebateSnapshotFromStepJournal(initial, [
    { round_number: 1, agent_role: "architect", status: "running", created_at: "2026-12-01T10:00:00.000Z", output_payload: { debate: snapshot("running") } },
    completed(1, "architect", "2026-12-01T11:00:00.000Z", null),
    completed(1, "red_team", "2026-12-01T12:00:00.000Z", "not-an-object"),
    completed(1, "judge", "2026-12-01T13:00:00.000Z", []),
    completed(0, "architect", "2026-12-01T14:00:00.000Z", snapshot("invalid-round")),
    completed(1, "system_admin", "2026-12-01T15:00:00.000Z", snapshot("unknown-role")),
    completed(1, "judge", "invalid-date", snapshot("invalid-date")),
    completed(1, "red_team", "2026-12-01T16:00:00.000Z", { ...snapshot("invalid-config"), config: { maxRounds: 101 } })
  ]);
  assert.deepEqual(recovered, initial);
});

test("snapshots from another debate or mismatched owner/workspace identity are rejected", () => {
  const initial = {
    ...snapshot("initial"),
    userId: "user-12345678",
    workspaceId: "workspace-12345678"
  };
  const sameIdentity = (marker: string, overrides: Record<string, unknown> = {}) => ({
    ...snapshot(marker),
    userId: "user-12345678",
    workspaceId: "workspace-12345678",
    ...overrides
  });
  const invalidSnapshots = [
    sameIdentity("wrong-id", { id: "debate-other-123456" }),
    sameIdentity("wrong-question", { question: "A different question" }),
    sameIdentity("wrong-user", { userId: "user-other-123456" }),
    sameIdentity("wrong-workspace", { workspaceId: "workspace-other-123456" })
  ];
  for (const [index, invalid] of invalidSnapshots.entries()) {
    assert.deepEqual(
      restoreDebateSnapshotFromStepJournal(initial, [completed(1, "architect", `2026-12-01T10:0${index}:00.000Z`, invalid)]),
      initial,
      `invalid identity snapshot ${index} must be ignored`
    );
  }
  const valid = sameIdentity("valid");
  assert.deepEqual(
    restoreDebateSnapshotFromStepJournal(initial, [completed(1, "architect", "2026-12-01T11:00:00.000Z", valid)]),
    valid
  );
});

test("same-round recovery follows Architect, Red Team, Judge even when timestamps are skewed", () => {
  const initial = snapshot("initial");
  const recovered = restoreDebateSnapshotFromStepJournal(initial, [
    completed(1, "judge", "2026-12-01T08:00:00.000Z", snapshot("judge", "converged")),
    completed(1, "red_team", "2026-12-01T10:00:00.000Z", snapshot("red-team")),
    completed(1, "architect", "2026-12-01T12:00:00.000Z", snapshot("architect"))
  ]);
  assert.equal((recovered as { marker: string }).marker, "judge");
});

test("latest retry snapshot wins within one role before later roles are applied", () => {
  const initial = snapshot("initial");
  const recovered = restoreDebateSnapshotFromStepJournal(initial, [
    completed(1, "architect", "2026-12-01T09:00:00.000Z", snapshot("architect-first")),
    completed(1, "architect", "2026-12-01T10:00:00.000Z", snapshot("architect-retry")),
    completed(1, "judge", "2026-12-01T07:00:00.000Z", snapshot("judge", "converged")),
    completed(1, "red_team", "2026-12-01T08:00:00.000Z", snapshot("red-team"))
  ]);
  assert.equal((recovered as { marker: string }).marker, "judge");
});

test("same-timestamp snapshots use deterministic Architect, Red Team, Judge order", () => {
  const initial = snapshot("initial");
  const time = "2026-12-01T10:00:00.000Z";
  const recovered = restoreDebateSnapshotFromStepJournal(initial, [
    completed(1, "judge", time, snapshot("judge", "converged")),
    completed(1, "red_team", time, snapshot("red-team")),
    completed(1, "architect", time, snapshot("architect"))
  ]);
  assert.equal((recovered as { marker: string }).marker, "judge");
});

test("selection advances architect, red team, judge and then next round", () => {
  const steps = [
    { round_number: 1, agent_role: "architect", status: "completed" },
    { round_number: 1, agent_role: "red_team", status: "completed" }
  ];
  assert.deepEqual(selectNextDebateExecutionStep(steps, 2), { round: 1, role: "judge" });
  assert.deepEqual(selectNextDebateExecutionStep([...steps, { round_number: 1, agent_role: "judge", status: "completed" }], 2), { round: 2, role: "architect" });
});

test("failed or running steps remain candidates for claim/retry and completed duplicates do not repeat", () => {
  const steps = [
    { round_number: 1, agent_role: "architect", status: "completed" },
    { round_number: 1, agent_role: "architect", status: "failed" },
    { round_number: 1, agent_role: "red_team", status: "running" }
  ];
  assert.deepEqual(selectNextDebateExecutionStep(steps, 1), { round: 1, role: "red_team" });
});

test("no next step is returned when all configured steps are completed", () => {
  const steps = ["architect", "red_team", "judge"].map(agent_role => ({ round_number: 1, agent_role, status: "completed" }));
  assert.equal(selectNextDebateExecutionStep(steps, 1), null);
  assert.equal(selectNextDebateExecutionStep(steps, 0), null);
});


test("completed journal rows with invalid or foreign snapshots fail closed", () => {
  const initial = {
    ...snapshot("initial"),
    userId: "user-12345678",
    workspaceId: "workspace-12345678"
  };
  const valid = {
    ...snapshot("valid"),
    userId: "user-12345678",
    workspaceId: "workspace-12345678"
  };
  assert.equal(hasInvalidCompletedDebateStepSnapshots(initial, [
    completed(1, "architect", "2026-12-02T00:00:00.000Z", valid)
  ]), false);
  assert.equal(hasInvalidCompletedDebateStepSnapshots(initial, [
    completed(1, "architect", "2026-12-02T00:00:00.000Z", null)
  ]), true);
  assert.equal(hasInvalidCompletedDebateStepSnapshots(initial, [
    completed(1, "red_team", "2026-12-02T00:00:00.000Z", {
      ...valid,
      workspaceId: "workspace-other-123456"
    })
  ]), true);
  assert.equal(hasInvalidCompletedDebateStepSnapshots(initial, [
    { round_number: 1, agent_role: "judge", status: "failed", created_at: "invalid", output_payload: null }
  ]), false);
});


test("recovery rejects a completed later role after a missing predecessor", () => {
  const steps = [
    { round_number: 1, agent_role: "architect", status: "completed" },
    { round_number: 1, agent_role: "judge", status: "completed" }
  ];
  assert.equal(hasDebateJournalProgressionGap(steps, 3), true);
});

test("recovery rejects a later round completed before the prior round is complete", () => {
  const steps = [
    { round_number: 1, agent_role: "architect", status: "completed" },
    { round_number: 1, agent_role: "red_team", status: "completed" },
    { round_number: 2, agent_role: "architect", status: "completed" }
  ];
  assert.equal(hasDebateJournalProgressionGap(steps, 3), true);
});

test("recovery accepts a contiguous completed prefix and a failed next step", () => {
  const steps = [
    { round_number: 1, agent_role: "architect", status: "completed" },
    { round_number: 1, agent_role: "red_team", status: "completed" },
    { round_number: 1, agent_role: "judge", status: "completed" },
    { round_number: 2, agent_role: "architect", status: "failed" }
  ];
  assert.equal(hasDebateJournalProgressionGap(steps, 3), false);
});

test("recovery rejects duplicate and out-of-range completed journal steps", () => {
  assert.equal(hasDebateJournalProgressionGap([
    { round_number: 1, agent_role: "architect", status: "completed" },
    { round_number: 1, agent_role: "architect", status: "completed" }
  ], 3), true);
  assert.equal(hasDebateJournalProgressionGap([
    { round_number: 4, agent_role: "architect", status: "completed" }
  ], 3), true);
});


test("recovery rejects snapshots that change the original debate execution budget or providers", () => {
  const config = {
    maxRounds: 3,
    convergenceScore: 85,
    architect: { provider: "openai", model: "gpt-4.1-mini" },
    redTeam: { provider: "gemini", model: "gemini-2.5-flash" },
    judge: { provider: "openai", model: "gpt-4.1-mini" }
  };
  const initial = { ...snapshot("initial"), config };
  const valid = { ...snapshot("valid"), config };
  assert.equal(hasInvalidCompletedDebateStepSnapshots(initial, [
    completed(1, "architect", "2026-12-02T00:00:00.000Z", valid)
  ]), false);
  const altered = [
    { ...valid, config: { ...config, maxRounds: 100 } },
    { ...valid, config: { ...config, convergenceScore: 10 } },
    { ...valid, config: { ...config, judge: { provider: "gemini", model: "gemini-2.5-pro" } } },
    { ...valid, config: { ...config, architect: { provider: "openai", model: "unapproved-model" } } },
    { ...snapshot("missing-config") }
  ];
  for (const [index, foreignConfig] of altered.entries()) {
    const step = completed(1, "architect", `2026-12-02T00:0${index}:00.000Z`, foreignConfig);
    assert.equal(hasInvalidCompletedDebateStepSnapshots(initial, [step]), true, `config mismatch ${index} must fail closed`);
    assert.deepEqual(restoreDebateSnapshotFromStepJournal(initial, [step]), initial);
  }
});


test("completed snapshots with malformed or non-contiguous round structures fail closed", () => {
  const initial = { ...snapshot("initial"), config: { maxRounds: 3 } };
  const validRound = (round: number) => ({
    round,
    architect: { position: "A testable proposal", claims: [] },
    redTeam: { verdict: "mixed", attacks: [], unresolvedQuestions: [] },
    judge: { status: "revise", winner: "neither", decision: "More evidence is required.", rationale: [] },
    createdAt: "2026-12-02T00:00:00.000Z"
  });
  const valid = { ...snapshot("valid"), config: { maxRounds: 3 }, rounds: [validRound(1)] };
  assert.equal(hasInvalidCompletedDebateStepSnapshots(initial, [
    completed(1, "architect", "2026-12-02T00:00:00.000Z", valid)
  ]), false);

  const invalidSnapshots = [
    { ...valid, rounds: [null] },
    { ...valid, rounds: [{ ...validRound(1), round: 0 }] },
    { ...valid, rounds: [{ ...validRound(1), round: 2 }] },
    { ...valid, rounds: [{ ...validRound(1), createdAt: "invalid-date" }] },
    { ...valid, rounds: [{ ...validRound(1), architect: null }] },
    { ...valid, rounds: [{ ...validRound(1), redTeam: { verdict: "unknown", attacks: [], unresolvedQuestions: [] } }] },
    { ...valid, rounds: [{ ...validRound(1), judge: { status: "unknown", winner: "neither", decision: "x", rationale: [] } }] },
    { ...valid, rounds: [validRound(1), validRound(1)] },
    { ...valid, rounds: [validRound(1), validRound(2), validRound(3), validRound(4)] }
  ];

  for (const [index, malformed] of invalidSnapshots.entries()) {
    const step = completed(1, "architect", `2026-12-02T00:0${index}:00.000Z`, malformed);
    assert.equal(hasInvalidCompletedDebateStepSnapshots(initial, [step]), true, `malformed round snapshot ${index} must fail closed`);
    assert.deepEqual(restoreDebateSnapshotFromStepJournal(initial, [step]), initial);
  }
});


test("GET progress restores the latest validated journal snapshot and fails closed on journal gaps", () => {
  const start = serverSource.indexOf('if(progressMatch&&req.method==="GET"){');
  const end = serverSource.indexOf('if(advanceMatch&&req.method==="POST"){', start);
  assert.ok(start >= 0 && end > start, "progress route must be present before advance route");
  const route = serverSource.slice(start, end);
  assert.ok(route.includes("hasInvalidCompletedDebateStepSnapshots(debate,steps)"));
  assert.ok(route.includes("hasDebateJournalProgressionGap(steps,debate.config?.maxRounds??3)"));
  assert.ok(route.includes("restoreDebateSnapshotFromStepJournal(debate,steps)"));
  assert.ok(route.includes('complete:recovered.status!=="running"'));
  assert.ok(route.includes('code:"JOURNAL_STATE_INCONSISTENCY"'));
});
