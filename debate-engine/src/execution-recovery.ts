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
const ROLE_ORDER = new Map<DebateAgentRole, number>(ROLES.map((role, index) => [role, index] as const));
const DEBATE_STATUSES = new Set(["running", "converged", "provisional", "unresolved"]);

function isDebateAgentRole(value: string): value is DebateAgentRole {
  return ROLE_ORDER.has(value as DebateAgentRole);
}

const CRITIQUE_VERDICTS = new Set(["challenge", "accept", "mixed"]);
const DECISION_STATUSES = new Set(["revise", "converged", "provisional", "unresolved"]);
const JUDGE_WINNERS = new Set(["architect", "red_team", "neither"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isRecoverableDebateRound(value: unknown, expectedRound: number, maxRounds: number): boolean {
  if (!isRecord(value)) return false;
  if (!Number.isInteger(value.round) || value.round !== expectedRound || value.round > maxRounds) return false;
  if (typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt))) return false;

  const architect = value.architect;
  if (!isRecord(architect) || typeof architect.position !== "string" || !architect.position.trim() || !Array.isArray(architect.claims)) return false;

  const redTeam = value.redTeam;
  if (
    !isRecord(redTeam)
    || typeof redTeam.verdict !== "string"
    || !CRITIQUE_VERDICTS.has(redTeam.verdict)
    || !Array.isArray(redTeam.attacks)
    || !Array.isArray(redTeam.unresolvedQuestions)
  ) return false;

  const judge = value.judge;
  if (
    !isRecord(judge)
    || typeof judge.status !== "string"
    || !DECISION_STATUSES.has(judge.status)
    || typeof judge.winner !== "string"
    || !JUDGE_WINNERS.has(judge.winner)
    || typeof judge.decision !== "string"
    || !Array.isArray(judge.rationale)
  ) return false;

  return true;
}

function isRecoverableDebateSnapshot(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const snapshot = value;
  if (typeof snapshot.id !== "string" || !snapshot.id.trim()) return false;
  if (typeof snapshot.question !== "string" || !snapshot.question.trim()) return false;
  if (typeof snapshot.status !== "string" || !DEBATE_STATUSES.has(snapshot.status)) return false;
  if (!Array.isArray(snapshot.rounds)) return false;

  let maxRounds = 100;
  if (snapshot.config !== undefined) {
    if (!isRecord(snapshot.config)) return false;
    const config = snapshot.config;
    if (typeof config.maxRounds !== "number" || !Number.isInteger(config.maxRounds) || config.maxRounds < 1 || config.maxRounds > 100) return false;
    maxRounds = config.maxRounds;
  }
  if (snapshot.rounds.length > maxRounds) return false;
  return snapshot.rounds.every((round, index) => isRecoverableDebateRound(round, index + 1, maxRounds));
}

function matchesInitialExecutionConfig(initialConfig: unknown, snapshotConfig: unknown): boolean {
  if (initialConfig === undefined || initialConfig === null) return true;
  if (!initialConfig || typeof initialConfig !== "object" || Array.isArray(initialConfig)) return false;
  if (!snapshotConfig || typeof snapshotConfig !== "object" || Array.isArray(snapshotConfig)) return false;
  const baseline = initialConfig as Record<string, unknown>;
  const restored = snapshotConfig as Record<string, unknown>;
  for (const key of ["maxRounds", "convergenceScore"] as const) {
    if (baseline[key] !== undefined && restored[key] !== baseline[key]) return false;
  }
  for (const role of ["architect", "redTeam", "judge"] as const) {
    const originalAgent = baseline[role];
    if (originalAgent === undefined) continue;
    const restoredAgent = restored[role];
    if (!originalAgent || typeof originalAgent !== "object" || Array.isArray(originalAgent)) return false;
    if (!restoredAgent || typeof restoredAgent !== "object" || Array.isArray(restoredAgent)) return false;
    const original = originalAgent as Record<string, unknown>;
    const current = restoredAgent as Record<string, unknown>;
    if (original.provider !== current.provider || original.model !== current.model) return false;
  }
  return true;
}

function belongsToInitialDebate(initial: unknown, snapshot: Record<string, unknown>): boolean {
  if (!initial || typeof initial !== "object" || Array.isArray(initial)) return true;
  const baseline = initial as Record<string, unknown>;
  if (typeof baseline.id === "string" && snapshot.id !== baseline.id) return false;
  if (typeof baseline.question === "string" && snapshot.question !== baseline.question) return false;
  if (baseline.userId !== undefined && snapshot.userId !== baseline.userId) return false;
  if (baseline.workspaceId !== undefined && snapshot.workspaceId !== baseline.workspaceId) return false;
  if (!matchesInitialExecutionConfig(baseline.config, snapshot.config)) return false;
  return true;
}

type RecoverableStep = DebateStepJournalRecord & { created_at: string; role: DebateAgentRole; snapshot: Record<string, unknown>; timestamp: number };

function toRecoverableStep(step: DebateStepJournalRecord): RecoverableStep | null {
  if (!Number.isInteger(step.round_number) || step.round_number < 1) return null;
  if (!isDebateAgentRole(step.agent_role) || step.status !== "completed") return null;
  const timestamp = Date.parse(step.created_at ?? "");
  if (!Number.isFinite(timestamp)) return null;
  const snapshot = step.output_payload?.debate;
  if (!isRecoverableDebateSnapshot(snapshot)) return null;
  return { ...step, role: step.agent_role, created_at: step.created_at!, snapshot, timestamp };
}

export function restoreDebateSnapshotFromStepJournal<T>(
  initial: T,
  steps: readonly DebateStepJournalRecord[]
): T {
  const ordered = steps
    .map(toRecoverableStep)
    .filter((step): step is RecoverableStep => step !== null && belongsToInitialDebate(initial, step.snapshot))
    .sort((a, b) =>
      a.round_number - b.round_number
      || ROLE_ORDER.get(a.role)! - ROLE_ORDER.get(b.role)!
      || a.timestamp - b.timestamp
    );
  let recovered = initial;
  for (const step of ordered) recovered = step.snapshot as T;
  return recovered;
}

export function hasInvalidCompletedDebateStepSnapshots(
  initial: unknown,
  steps: readonly DebateStepJournalRecord[]
): boolean {
  return steps.some(step => {
    if (step.status !== "completed") return false;
    const recoverable = toRecoverableStep(step);
    return !recoverable || !belongsToInitialDebate(initial, recoverable.snapshot);
  });
}

export function selectNextDebateExecutionStep(
  steps: readonly Pick<DebateStepJournalRecord, "round_number" | "agent_role" | "status">[],
  maxRounds: number
): DebateExecutionSelection | null {
  const rounds = Number.isFinite(maxRounds) ? Math.min(100, Math.max(0, Math.floor(maxRounds))) : 0;
  for (let round = 1; round <= rounds; round++) {
    for (const role of ROLES) {
      const completed = steps.some(step => step.round_number === round && step.agent_role === role && step.status === "completed");
      if (!completed) return { round, role };
    }
  }
  return null;
}


/**
 * Detects a completed journal step that appears after an earlier configured
 * step is missing. A later completed role/round must never make recovery
 * silently replay a predecessor that the journal claims to have passed.
 */
export function hasDebateJournalProgressionGap(
  steps: readonly Pick<DebateStepJournalRecord, "round_number" | "agent_role" | "status">[],
  maxRounds: number
): boolean {
  const rounds = Number.isInteger(maxRounds) ? Math.min(100, Math.max(0, maxRounds)) : 0;
  const completed = new Set<string>();

  for (const step of steps) {
    if (step.status !== "completed") continue;
    if (
      !Number.isInteger(step.round_number)
      || step.round_number < 1
      || step.round_number > rounds
      || !isDebateAgentRole(step.agent_role)
    ) return true;

    const key = `${step.round_number}:${step.agent_role}`;
    if (completed.has(key)) return true;
    completed.add(key);
  }

  let missingPredecessor = false;
  for (let round = 1; round <= rounds; round++) {
    for (const role of ROLES) {
      const isCompleted = completed.has(`${round}:${role}`);
      if (!isCompleted) missingPredecessor = true;
      else if (missingPredecessor) return true;
    }
  }
  return false;
}
