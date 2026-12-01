import type { Debate, AgentRole } from "./types.js";

/**
 * Captures the prompt-relevant state for one durable agent step.
 * It intentionally excludes user/workspace identity and stores only the role's
 * provider/model configuration, not credentials.
 */
export function buildDebateStepInputSnapshot(
  debate: Debate,
  roundNumber: number,
  agentRole: AgentRole
): Record<string, unknown> {
  const config = debate.config;
  const priorRounds = debate.rounds.filter(round => round.round < roundNumber);
  const currentRound = debate.rounds.find(round => round.round === roundNumber);
  const agentConfig = agentRole === "red_team" ? config?.redTeam : config?.[agentRole];
  const maxRounds = config?.maxRounds ?? 3;

  return {
    schemaVersion: 1,
    debateId: debate.id,
    question: debate.question,
    context: debate.context ?? "",
    roundNumber,
    agentRole,
    maxRounds,
    finalRound: roundNumber >= maxRounds,
    agent: agentConfig ? { provider: agentConfig.provider, model: agentConfig.model } : null,
    priorRounds,
    currentRound: agentRole === "architect" ? null : currentRound ?? null,
    nextRoundObjective: agentRole === "architect" ? priorRounds.at(-1)?.judge.nextRoundObjective ?? null : null,
    convergenceScore: agentRole === "judge" ? config?.convergenceScore ?? 85 : null
  };
}
