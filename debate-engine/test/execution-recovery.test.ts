import test from "node:test";
import assert from "node:assert/strict";
import { restoreDebateSnapshotFromStepJournal, selectNextDebateExecutionStep } from "../src/execution-recovery.js";

const completed = (round_number: number, agent_role: string, created_at: string, debate: unknown) => ({
  round_number, agent_role, status: "completed", created_at, output_payload: { debate }
});

test("recovery restores the latest completed snapshot in journal order", () => {
  const initial = { status: "running", marker: "initial" };
  const first = { status: "running", marker: "architect" };
  const latest = { status: "completed", marker: "judge" };
  const recovered = restoreDebateSnapshotFromStepJournal(initial, [
    completed(1, "judge", "2026-12-01T12:00:00.000Z", latest),
    completed(1, "architect", "2026-12-01T10:00:00.000Z", first),
    { round_number: 1, agent_role: "red_team", status: "failed", created_at: "2026-12-01T11:00:00.000Z", output_payload: { debate: { marker: "failed" } } }
  ]);
  assert.deepEqual(recovered, latest);
});

test("unfinished or malformed journal snapshots never overwrite recovered state", () => {
  const initial = { status: "running", marker: "saved" };
  const recovered = restoreDebateSnapshotFromStepJournal(initial, [
    { round_number: 1, agent_role: "architect", status: "running", created_at: "2026-12-01T10:00:00.000Z", output_payload: { debate: { marker: "running" } } },
    completed(1, "architect", "2026-12-01T11:00:00.000Z", null),
    completed(1, "red_team", "2026-12-01T12:00:00.000Z", "not-an-object")
  ]);
  assert.deepEqual(recovered, initial);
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
