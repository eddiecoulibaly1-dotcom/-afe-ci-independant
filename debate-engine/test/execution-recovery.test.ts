import test from "node:test";
import assert from "node:assert/strict";
import { restoreDebateSnapshotFromStepJournal, selectNextDebateExecutionStep } from "../src/execution-recovery.js";

const snapshot = (marker: string, status: "running" | "completed" | "converged" | "provisional" | "unresolved" = "running") => ({
  id: "debate-12345678",
  question: "Test recovery question",
  status,
  rounds: [],
  marker
});
const completed = (round_number: number, agent_role: string, created_at: string, debate: unknown) => ({
  round_number, agent_role, status: "completed", created_at, output_payload: { debate }
});

test("recovery restores the latest valid completed snapshot in journal order", () => {
  const initial = snapshot("initial");
  const first = snapshot("architect");
  const latest = snapshot("judge", "completed");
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

test("same-timestamp snapshots use deterministic Architect, Red Team, Judge order", () => {
  const initial = snapshot("initial");
  const time = "2026-12-01T10:00:00.000Z";
  const recovered = restoreDebateSnapshotFromStepJournal(initial, [
    completed(1, "judge", time, snapshot("judge", "completed")),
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
