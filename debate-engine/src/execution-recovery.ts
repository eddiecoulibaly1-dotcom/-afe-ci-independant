export type DebateAgentRole = "architect" | "red_team" | "judge";
export type DebateStepJournalRecord = {
  round_number: number;
  agent_role: string;
  status: string;
  created_at?: string;
  output_payload?: { debate?: unknown } | null;
};
export type DebateExecutionSelection = { round: number; role: DebateAgentRole };

const ROLES: readonly DebateAgentRole[] = ["architect", "red_team", "judge"];

export function restoreDebateSnapshotFromStepJournal<T>(
  initial: T,
  steps: readonly DebateStepJournalRecord[]
): T {
  let recovered = initial;
  const ordered = [...steps].sort((a, b) => {
    const roundDelta = a.round_number - b.round_number;
    if (roundDelta !== 0) return roundDelta;
    const aTime = Date.parse(a.created_at ?? "");
    const bTime = Date.parse(b.created_at ?? "");
    if (!Number.isFinite(aTime) || !Number.isFinite(bTime)) return 0;
    return aTime - bTime;
  });
  for (const step of ordered) {
    const snapshot = step.output_payload?.debate;
    if (step.status === "completed" && snapshot && typeof snapshot === "object") {
      recovered = snapshot as T;
    }
  }
  return recovered;
}

export function selectNextDebateExecutionStep(
  steps: readonly Pick<DebateStepJournalRecord, "round_number" | "agent_role" | "status">[],
  maxRounds: number
): DebateExecutionSelection | null {
  const rounds = Number.isFinite(maxRounds) ? Math.max(0, Math.floor(maxRounds)) : 0;
  for (let round = 1; round <= rounds; round++) {
    for (const role of ROLES) {
      const completed = steps.some(step => step.round_number === round && step.agent_role === role && step.status === "completed");
      if (!completed) return { round, role };
    }
  }
  return null;
}
