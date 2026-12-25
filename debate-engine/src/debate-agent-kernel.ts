import { agentSystem, isPlainRecord } from "./agent-kernel.js";
import type { AgentRole, Debate, DebateRound, Claim } from "./types.js";

const ROLE_RULES: Record<AgentRole,string> = {
  architect:"Propose des options réfutables. Les références déclarées restent des pistes; distingue faits, hypothèses et opinions.",
  red_team:"Réfute et propose une alternative. N'accepte aucune preuve sur la seule présence d'une référence; contrôle les incertitudes.",
  judge:"Arbitre à partir de l'audit déterministe. Une lacune factuelle bloquante sans source entraîne la suspension, même si les notes sont élevées; les références déclarées non vérifiées ne permettent qu'une recommandation conditionnelle."
};
export function debateAgentSystem(role: AgentRole, base: string): string {
  return agentSystem("Debate Engine / "+role, ROLE_RULES[role], base);
}
export function assertDebateRoundLimit(max: number): void {
  if (!Number.isInteger(max) || max < 1 || max > 6) throw new Error("AGENT_KERNEL_INVALID_ROUND_LIMIT");
}
function hasRedTeam(round: DebateRound): boolean {
  // Compatibility with already-persisted nonempty critiques before the explicit completion marker.
  return round.redTeamCompleted === true || round.redTeam.attacks.length > 0 ||
    round.redTeam.unresolvedQuestions.length > 0 || round.redTeam.verdict !== "challenge";
}
export function assertDebateStep(debate: Debate, role: AgentRole, roundNo: number, max: number): void {
  assertDebateRoundLimit(max);
  if (!Number.isInteger(roundNo) || roundNo < 1 || roundNo > max) throw new Error("AGENT_KERNEL_INVALID_ROUND");
  const rounds=debate.rounds;
  if (new Set(rounds.map(r=>r.round)).size !== rounds.length) throw new Error("AGENT_KERNEL_DUPLICATE_ROUND");
  for (let n=1;n<roundNo;n++) {
    const prior=rounds.find(r=>r.round===n);
    if (!prior?.architect || !prior.judge?.decision || !hasRedTeam(prior)) throw new Error("AGENT_KERNEL_PRIOR_ROUND_REQUIRED");
  }
  if (role === "judge") {
    const current=rounds.find(r=>r.round===roundNo);
    if (!current?.architect || !hasRedTeam(current)) throw new Error("AGENT_KERNEL_RED_TEAM_REQUIRED");
  }
}
export function assertClaims(claims: unknown): asserts claims is Claim[] {
  if (!Array.isArray(claims) || claims.length > 100) throw new Error("AGENT_KERNEL_INVALID_CLAIMS");
  const seen=new Set<string>();
  for (const claim of claims) {
    if (!isPlainRecord(claim) || typeof claim.id !== "string" || !claim.id || claim.id !== claim.id.trim() || claim.id.length > 200 ||
        typeof claim.statement !== "string" || !claim.statement.trim() || claim.statement.length > 20000 ||
        !["fact","hypothesis","opinion"].includes(claim.type as string) || typeof claim.evidenceRequired !== "boolean" ||
        typeof claim.confidence !== "number" || !Number.isFinite(claim.confidence) || claim.confidence < 0 || claim.confidence > 1 ||
        (claim.evidenceRefs !== undefined && (!Array.isArray(claim.evidenceRefs) || claim.evidenceRefs.length > 50 ||
          claim.evidenceRefs.some(x=>typeof x !== "string" || !x.trim() || x.length > 2000)))) throw new Error("AGENT_KERNEL_INVALID_CLAIM");
    if (seen.has(claim.id)) throw new Error("AGENT_KERNEL_DUPLICATE_CLAIM");
    seen.add(claim.id);
  }
}
