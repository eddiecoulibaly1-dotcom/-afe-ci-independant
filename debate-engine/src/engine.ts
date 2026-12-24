import { researchIndependentData } from "./independent-research.js";
import { decisionMode, macroDecision } from "./decision-mode.js";
import { buildQuantitativeAudit, canDeclareEconomicWinner } from "./quantitative-reasoning.js";
import { randomUUID } from "node:crypto";
import type { Debate, DebateConfig, DebateRound, Proposal, Critique, JudgeDecision, Scorecard, ResearchRecheck } from "./types.js";
import { proposalSchema, critiqueSchema, judgeSchema } from "./schema.js";
import { callModel } from "./providers.js";
import { ARCHITECT_SYSTEM, RED_TEAM_SYSTEM, JUDGE_SYSTEM, architectPrompt, redTeamPrompt, judgePrompt } from "./prompts.js";
import { finalizeJudgeScore, scoreDelta } from "./scoring.js";
import { auditClaims } from "./evidence.js";
import { researchPublicData, researchContext, resolveObservationClaims, type ResearchDossier } from "./public-research.js";

function validateRedTeamCritique(critique: Critique, architect: Proposal): void {
  const claimIds = new Set(architect.claims.map(claim => claim.id));
  if (critique.verdict === "challenge" && critique.attacks.length === 0) {
    throw new Error("RED_TEAM_OBJECTIONS_REQUIRED");
  }
  for (const attack of critique.attacks) {
    if (!attack.claimId || !claimIds.has(attack.claimId)) {
      throw new Error("RED_TEAM_ATTACK_CLAIM_ID_REQUIRED");
    }
    if (!attack.argument.trim()) {
      throw new Error("RED_TEAM_ATTACK_ARGUMENT_REQUIRED");
    }
    if ((attack.severity === "high" || attack.severity === "critical") && attack.evidenceNeeded.length === 0) {
      throw new Error("RED_TEAM_ATTACK_EVIDENCE_REQUIRED");
    }
  }
}

const emptyScorecard = (): Scorecard => ({ buyerValue: 0, sellerValue: 0, coteDIvoireFit: 0, marketplaceLiquidity: 0, differentiation: 0, trustFraud: 0, technicalFeasibility: 0, acquisition: 0, monetization: 0 });
const DECISION_GAP = 2.5;

function winnerFromScores(judge: JudgeDecision): "architect" | "red_team" | "neither" {
  const delta = judge.architectScore - judge.redTeamScore;
  if (Math.abs(delta) < DECISION_GAP) return "neither";
  return delta > 0 ? "architect" : "red_team";
}
function decisionLabel(winner: "architect" | "red_team") { return winner === "architect" ? "Architecte" : "Red Team"; }

function buildActionableDecision(judge: JudgeDecision, evidenceAudit: ReturnType<typeof auditClaims>, finalRound: boolean): JudgeDecision {
  const winner = winnerFromScores(judge);
  if (!finalRound) return { ...judge, status: "revise", winner, confidence: "low" };
  if (winner === "neither") {
    const evidenceBlocked = evidenceAudit.blocking;
    return {
      ...judge, status: evidenceBlocked ? "provisional" : "unresolved", winner: "neither", confidence: "low",
      decision: evidenceBlocked
        ? "Décision provisoire : aucune option ne peut être retenue tant que l'audit des preuves reste bloquant."
        : "Aucune option ne domine suffisamment : conserver les deux options et exécuter un test discriminant avant de choisir.",
      rationale: [
        ...judge.rationale,
        `Écart final inférieur à ${DECISION_GAP} points : les alternatives restent réellement indissociables après arbitrage.`,
        ...(evidenceBlocked ? ["L'audit des preuves est bloquant ; l'absence de gagnant ne lève pas cette réserve."] : [])
      ],
      risks: [...(judge.risks ?? []), "Le moteur ne dispose pas d'un avantage suffisamment net pour recommander une option.", ...(evidenceBlocked ? ["Les preuves doivent être vérifiées avant toute décision définitive."] : [])],
      tests: [...(judge.tests ?? []), ...(evidenceAudit.nextTests ?? [])]
    };
  }

  const evidenceRisk = evidenceAudit.unsupportedCriticalClaims.length + evidenceAudit.unsupportedHighImpactClaims.length + (evidenceAudit.blocking ? 1 : 0);
  const criticalAttacks = (judge.criticalDisagreements ?? []).length;
  const confidence: "high" | "moderate" | "low" = evidenceRisk === 0 && criticalAttacks === 0 && scoreDelta(judge) >= 8 ? "high" : scoreDelta(judge) >= 4 ? "moderate" : "low";
  const provisional = evidenceRisk > 0 || criticalAttacks > 0 || confidence !== "high";
  const status = provisional ? "provisional" : "converged";
  const winnerLabel = decisionLabel(winner);
  const riskList = [
    ...(judge.risks ?? []),
    ...(judge.criticalDisagreements ?? []).map((x) => `Risque à surveiller : ${x}`),
    ...(evidenceAudit.nextTests ?? []).slice(0, 4).map((x) => `Validation nécessaire : ${x}`)
  ].slice(0, 8);
  const tests = [...new Set([...(judge.tests ?? []), ...(evidenceAudit.nextTests ?? [])])].slice(0, 8);
  const reversalConditions = [
    `Inverser la décision si un test critique invalide l'hypothèse centrale de ${winnerLabel}.`,
    `Inverser la décision si l'alternative obtient un avantage d'au moins ${DECISION_GAP} points sur les mêmes critères après test.`,
    ...(judge.criticalDisagreements ?? []).slice(0, 2).map((x) => `Réexaminer si ce désaccord devient un blocage de faisabilité : ${x}`)
  ];

  return {
    ...judge, status, winner, confidence, risks: riskList, tests, reversalConditions,
    decision: `${status === "provisional" ? "Décision provisoire" : "Décision"} : ${winnerLabel}. ${judge.decision}`,
    rationale: [...judge.rationale, `Le score comparatif donne l'avantage à ${winnerLabel} de ${scoreDelta(judge)} points.`, provisional ? "Les objections et lacunes de preuve abaissent la confiance mais ne bloquent pas la décision : elles deviennent des risques et des tests." : "Aucune objection restante ne justifie de retarder la décision."]
  };
}

export function applyConvergencePolicy(judge: JudgeDecision, unresolvedQuestions: number, criticalAttacks: number, finalRound: boolean): JudgeDecision {
  const scored = finalizeJudgeScore(judge, unresolvedQuestions, criticalAttacks);
  return buildActionableDecision(scored, scored.evidenceAudit ?? { records: [], unsupportedCriticalClaims: [], unsupportedHighImpactClaims: [], confidence: 0, blocking: true, nextTests: ["Effectuer un audit des preuves avant de considérer la décision comme convergée."] }, finalRound);
}

function normalizeTerminalDecision(judge: JudgeDecision): JudgeDecision {
  const winner = winnerFromScores(judge);
  if (winner === "neither") {
    return {
      ...judge,
      status: "unresolved",
      winner: "neither",
      confidence: "low",
      decision: judge.decision || "Aucune option ne domine suffisamment : un test discriminant est nécessaire avant de choisir."
    };
  }

  if (judge.status === "unresolved" || judge.status === "revise") {
    const provisional = judge.confidence !== "high" || (judge.criticalDisagreements ?? []).length > 0;
    return {
      ...judge,
      status: provisional ? "provisional" : "converged",
      winner,
      confidence: provisional ? (judge.confidence === "low" ? "low" : "moderate") : "high",
      decision: judge.decision?.startsWith("Décision") ? judge.decision : `Décision provisoire : ${decisionLabel(winner)}. ${judge.decision || "La comparaison finale donne un avantage suffisant à cette option."}`,
      rationale: [...(judge.rationale ?? []), `Normalisation terminale : l'écart final de ${scoreDelta(judge)} points permet de départager les options.`]
    };
  }

  return { ...judge, winner };
}

function terminalFromLastRound(debate: Debate, reason: string): Debate {
  const last = debate.rounds.at(-1);
  if (!last) return buildContinuityDebate(debate.question, debate.context, debate.config ?? defaultConfig(), reason);
  const normalized = normalizeTerminalDecision(last.judge);
  const finalDecision: JudgeDecision = {
    ...normalized,
    rationale: [...normalized.rationale, `Débat terminé proprement : ${reason}`]
  };
  debate.status = finalDecision.status === "converged" || finalDecision.status === "provisional" ? finalDecision.status : "unresolved";
  debate.finalDecision = finalDecision;
  return debate;
}

function defaultConfig(): DebateConfig {
  return {
    maxRounds: 3,
    convergenceScore: 85,
    architect: { provider: "openai", model: "gpt-4.1-mini" },
    redTeam: { provider: "openai", model: "gpt-4.1-mini" },
    judge: { provider: "openai", model: "gpt-4.1-mini" }
  };
}

// Availability guarantee: if the model provider is temporarily unavailable,
// the discussion space still returns a usable, explicitly provisional decision
// instead of exposing a technical error to the user.
function buildContinuityDebate(question: string, context: string | undefined, config: DebateConfig, reason: string): Debate {
  const architect: Proposal = {
    position: `Mode de continuité : structurer immédiatement une première approche testable pour la question « ${question} ».`,
    claims: [{ id: "continuity-hypothesis", statement: "La meilleure première étape est une expérimentation limitée, mesurable et réversible.", type: "hypothesis", confidence: 0.55, evidenceRequired: true }],
    assumptions: ["Les contraintes et ressources disponibles doivent être vérifiées sur le terrain.", "Une expérimentation limitée permet de réduire le risque avant un déploiement plus large."],
    risks: ["Données de marché incomplètes", "Hypothèses non encore validées", "Risque d'exécution locale"],
    alternatives: ["Lancer directement à grande échelle", "Réduire le périmètre et tester une hypothèse critique"],
    scoreExpected: 50,
    nextTests: ["Identifier les trois hypothèses les plus critiques.", "Définir un pilote de petite taille avec un critère de réussite mesurable.", "Mesurer coût, adoption, satisfaction et réachat avant extension."]
  };
  const redTeam: Critique = {
    verdict: "challenge",
    attacks: [
      { severity: "high", argument: "Le périmètre initial doit être suffisamment concentré pour éviter de disperser les ressources.", evidenceNeeded: ["Taille du marché initial", "Coût d'acquisition", "Capacité opérationnelle"], confidence: 0.7 },
      { severity: "medium", argument: "Les hypothèses commerciales et opérationnelles doivent être testées avant d'investir davantage.", evidenceNeeded: ["Premières transactions", "Marge", "Taux de réachat"], confidence: 0.75 }
    ],
    strongestAlternative: "Un pilote court et mesurable avant tout élargissement.",
    unresolvedQuestions: ["Quel indicateur démontrera réellement la traction ?", "Quel seuil doit déclencher l'extension ou l'arrêt ?"]
  };
  const scorecard: Scorecard = { buyerValue: 5, sellerValue: 5, coteDIvoireFit: 6, marketplaceLiquidity: 4, differentiation: 4, trustFraud: 5, technicalFeasibility: 7, acquisition: 4, monetization: 4 };
  const judge: JudgeDecision = {
    status: "provisional", winner: "neither", architectScore: 50, redTeamScore: 50,
    architectScorecard: scorecard, redTeamScorecard: scorecard,
    acceptedClaims: ["Un pilote limité et mesurable est préférable à un déploiement irréversible."],
    rejectedClaims: [],
    criticalDisagreements: [],
    decision: "Mode de continuité : préparer un pilote limité, mesurable et réversible avant toute extension.",
    rationale: ["Le moteur principal n'a pas pu terminer l'analyse automatique.", `Continuité activée : ${reason}`, "Aucune option n'est artificiellement déclarée gagnante sans comparaison fiable."],
    confidence: "low",
    risks: architect.risks,
    tests: architect.nextTests,
    reversalConditions: ["Réviser la décision dès que les données terrain montrent une option clairement supérieure."]
  };
  const round: DebateRound = { round: 1, architect, redTeam, judge, evidenceAudit: auditClaims(architect.claims), createdAt: new Date().toISOString() };
  return { id: randomUUID(), question, context, status: "provisional", rounds: [round], finalDecision: judge, config };
}

/** Keep acquisition phases separate in persisted proposals/critique; combine only
 * for exact claim verification, never to average dissimilar definitions. */
function combineResearch(a?:ResearchDossier,b?:ResearchDossier):ResearchDossier|undefined{
  if(!a)return b;if(!b)return a;
  const observations=[...new Map([...a.observations,...b.observations].map(o=>[JSON.stringify([o.statement,o.url,o.nature]),o])).values()];
  const gaps=[...new Set([...a.gaps,...b.gaps])];
  return {provider:"multi-source-public",retrievedAt:b.retrievedAt,observations,gaps,documents:[...(a.documents??[]),...(b.documents??[])],status:observations.length?(gaps.length||a.status!=="complete"||b.status!=="complete"?"partial":"complete"):"unavailable"};
}
function refreshEvidence(round:DebateRound,question:string,dossier?:ResearchDossier){
  round.architect={...round.architect,claims:resolveObservationClaims(round.architect.claims,dossier)};
  round.evidenceAudit=auditClaims(round.architect.claims,dossier?.observations,decisionMode(question)==="macroeconomic");
  return round.evidenceAudit;
}
function recheckPrevious(rounds:DebateRound[],dossier?:ResearchDossier):ResearchRecheck[]{
  if(!dossier)return [];
  return rounds.flatMap(r=>{
    const previous=r.evidenceAudit??r.judge.evidenceAudit;
    if(!previous)return [];
    const contested=new Set(r.redTeam.attacks.map(a=>a.claimId));
    return r.architect.claims.flatMap(c=>{
      const record=previous.records.find(x=>x.claimId===c.id);
      if(!record||(!contested.has(c.id)&&record.status!=="unsupported"&&record.status!=="unverified"))return [];
      const [claim]=resolveObservationClaims([c],dossier);
      const check=auditClaims([claim!],dossier.observations,true).records[0]!;
      return [{round:r.round,claimId:c.id,statement:claim!.statement,previousStatus:record.status,status:check.status,evidenceRefs:check.status==="supported"?check.evidenceRefs:[]}];
    });
  }).slice(-40);
}
async function collectIndependent(question:string,researcher:typeof researchIndependentData|undefined){
  if(!researcher||decisionMode(question)!=="macroeconomic")return undefined;
  try{return await researcher(question);}catch{return {provider:"multi-source-public" as const,status:"unavailable" as const,observations:[],gaps:["Recherche complémentaire Red Team échouée; aucune donnée inventée."],retrievedAt:new Date().toISOString()};}
}
function independentContext(context:string|undefined,dossier?:ResearchDossier){
  return dossier?researchContext(context,dossier)+"\nRECHERCHE COMPLÉMENTAIRE RED TEAM : comparer les observations par périmètre, source, unité et période; distinguer les données régionales, nationales et modélisées. Ne pas qualifier automatiquement les divergences de contradiction.":context;
}
export async function runDebate(question: string, context: string | undefined, config: DebateConfig, modelCaller: typeof callModel = callModel, researcher: typeof researchPublicData | undefined = modelCaller === callModel ? researchPublicData : undefined, independentResearcher: typeof researchIndependentData | undefined = modelCaller === callModel ? researchIndependentData : undefined): Promise<Debate> {
  const debate: Debate = { id: randomUUID(), question, context, status: "running", rounds: [], config };
  const dossier = researcher ? await researcher(question) : undefined;
  const agentContext = dossier ? researchContext(context, dossier) : context;
  for (let roundNo = 1; roundNo <= config.maxRounds; roundNo++) {
    const finalRound = roundNo === config.maxRounds;
    let architect: Proposal;
    try {
      architect = await modelCaller<Proposal>({ ...config.architect, system: ARCHITECT_SYSTEM, prompt: architectPrompt(question, agentContext, debate.rounds, debate.rounds.at(-1)?.judge.nextRoundObjective), schemaName: "architect_proposal", schema: proposalSchema });
    } catch (error) {
      throw new Error(`ARCHITECT_AGENT_FAILED (tour ${roundNo}): ${error instanceof Error ? error.message : String(error)}`);
    }

    architect = { ...architect };
    delete architect.researchDossier;
    if (dossier) { architect.researchDossier = dossier; architect.claims = resolveObservationClaims(architect.claims, dossier); }
    const evidenceAudit = auditClaims(architect.claims, dossier?.observations, decisionMode(question) === "macroeconomic");
    const quantitativeAudit = buildQuantitativeAudit(architect.quantitativeOptions, decisionMode(question) === "financial_comparison");
    const partial: DebateRound = { round: roundNo, architect, evidenceAudit, quantitativeAudit, redTeam: { verdict: "challenge", attacks: [], unresolvedQuestions: [] }, redTeamCompleted: false, judge: { status: "revise", winner: "neither", architectScore: 0, redTeamScore: 0, architectScorecard: emptyScorecard(), redTeamScorecard: emptyScorecard(), acceptedClaims: [], rejectedClaims: [], criticalDisagreements: [], decision: "", rationale: [], evidenceAudit }, createdAt: new Date().toISOString() };
    const independent = await collectIndependent(question,independentResearcher);
    const combined=combineResearch(dossier,independent);
    const rechecks=independent?recheckPrevious(debate.rounds,combined):[];
    const reviewContext=rechecks.length?(independentContext(agentContext,independent)??"")+(rechecks.length?"\nRÉEXAMEN DES AFFIRMATIONS CONTESTÉES ANTÉRIEURES : "+JSON.stringify(rechecks):""):independentContext(agentContext,independent);
    if(independent)refreshEvidence(partial,question,combined);
    try {
      partial.redTeam = await modelCaller<Critique>({ ...config.redTeam, system: RED_TEAM_SYSTEM, prompt: redTeamPrompt(question, reviewContext, partial, debate.rounds.filter(item => item.round < roundNo)), schemaName: "red_team_critique", schema: critiqueSchema });
      delete partial.redTeam.researchDossier;delete partial.redTeam.researchRechecks;
      if(independent){partial.redTeam.researchDossier=independent;partial.redTeam.researchRechecks=rechecks;}
      validateRedTeamCritique(partial.redTeam, partial.architect);
      partial.redTeamCompleted = true;
    } catch (error) {
      throw new Error(`RED_TEAM_AGENT_FAILED (tour ${roundNo}): ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      const rawJudge = await modelCaller<JudgeDecision>({ ...config.judge, system: JUDGE_SYSTEM, prompt: judgePrompt(question, reviewContext, partial, config.convergenceScore, debate.rounds.filter(item => item.round < roundNo)), schemaName: "judge_decision", schema: judgeSchema });
      const arbitrated = applyConvergencePolicy({ ...rawJudge, evidenceAudit:partial.evidenceAudit }, partial.redTeam.unresolvedQuestions.length, partial.redTeam.attacks.filter((attack) => attack.severity === "critical").length, finalRound);
      const quantitativeGateRequired = quantitativeAudit.applicable;
      partial.judge = decisionMode(question) === "macroeconomic" ? macroDecision({ ...rawJudge, architectScore: arbitrated.architectScore, redTeamScore: arbitrated.redTeamScore }, partial.evidenceAudit??evidenceAudit, combined, finalRound) : quantitativeGateRequired && !canDeclareEconomicWinner(quantitativeAudit)
        ? {
            ...arbitrated, status: finalRound ? "unresolved" : "revise", winner: "neither", confidence: "low",
            decision: "Arbitrage économique suspendu : les données quantitatives obligatoires sont incomplètes ou la comparaison calculée est indisponible.",
            rationale: [...quantitativeAudit.instructions, "Les scores qualitatifs ne permettent pas de désigner un gagnant financier. Aucun gagnant économique ne peut être désigné avant une comparaison déterministe complète."],
            risks: [...(arbitrated.risks ?? []), "Données quantitatives insuffisantes pour départager économiquement les options."],
            tests: [...new Set([...(arbitrated.tests ?? []), ...quantitativeAudit.options.flatMap(option => option.missingInputs.map(input => `Renseigner : ${input} (${option.label})`))])]
          }
        : arbitrated;
    } catch (error) {
      throw new Error(`JUDGE_AGENT_FAILED (tour ${roundNo}): ${error instanceof Error ? error.message : String(error)}`);
    }
    debate.rounds.push(partial);
    // Always complete the configured debate rounds. An intermediate provisional decision is not a stop condition.
  }
  debate.finalDecision = debate.rounds.at(-1)?.judge;
  debate.status = debate.finalDecision?.status === "converged" || debate.finalDecision?.status === "provisional"
    ? debate.finalDecision.status
    : "unresolved";
  return debate;
}

/**
 * Executes exactly one agent in a debate. The returned debate contains the
 * durable intermediate state needed by the next invocation.
 */
export async function runDebateAgentStep(
  debate: Debate,
  role: "architect" | "red_team" | "judge",
  roundNo: number,
  modelCaller: typeof callModel = callModel,
  researcher: typeof researchPublicData | undefined = modelCaller === callModel ? researchPublicData : undefined,
  independentResearcher: typeof researchIndependentData | undefined = modelCaller === callModel ? researchIndependentData : undefined
): Promise<Debate> {
  const finalRound = roundNo >= (debate.config ?? defaultConfig()).maxRounds;
  const cfg = debate.config ?? defaultConfig();
  let round = debate.rounds.find(item => item.round === roundNo);
  if (role === "architect") {
    if (round?.architect) throw new Error("STEP_ALREADY_COMPLETED");
    const previousDossier = debate.rounds.find(item => item.architect.researchDossier)?.architect.researchDossier;
    const dossier: ResearchDossier | undefined = previousDossier ?? (researcher ? await researcher(debate.question) : undefined);
    const agentContext = dossier ? researchContext(debate.context, dossier) : debate.context;
    const rawArchitect = await modelCaller<Proposal>({
      ...cfg.architect, system: ARCHITECT_SYSTEM,
      prompt: architectPrompt(debate.question, agentContext, debate.rounds, debate.rounds.at(-1)?.judge.nextRoundObjective),
      schemaName: "architect_proposal", schema: proposalSchema
    });
    const architect: Proposal = { ...rawArchitect };
    delete architect.researchDossier;
    if (dossier) { architect.researchDossier = dossier; architect.claims = resolveObservationClaims(architect.claims, dossier); }
    const evidenceAudit = auditClaims(architect.claims, dossier?.observations, decisionMode(debate.question) === "macroeconomic");
    const quantitativeAudit = buildQuantitativeAudit(architect.quantitativeOptions, decisionMode(debate.question) === "financial_comparison");
    round = {
      round: roundNo, architect, evidenceAudit, quantitativeAudit,
      redTeam: { verdict: "challenge", attacks: [], unresolvedQuestions: [] },
      judge: { status: "revise", winner: "neither", architectScore: 0, redTeamScore: 0,
        architectScorecard: emptyScorecard(), redTeamScorecard: emptyScorecard(),
        acceptedClaims: [], rejectedClaims: [], criticalDisagreements: [], decision: "",
        rationale: [], evidenceAudit }, createdAt: new Date().toISOString()
    };
  } else {
    if (!round?.architect) throw new Error("ARCHITECT_STEP_REQUIRED");
    const dossier = round.architect.researchDossier;
    const agentContext = dossier ? researchContext(debate.context, dossier) : debate.context;
    if (role === "red_team") {
      if (round.redTeamCompleted || round.redTeam.attacks.length > 0 || round.redTeam.unresolvedQuestions.length > 0 || round.redTeam.verdict !== "challenge") throw new Error("STEP_ALREADY_COMPLETED");
      const independent=await collectIndependent(debate.question,independentResearcher);
      const combined=combineResearch(dossier,independent);
      if(independent)refreshEvidence(round,debate.question,combined);
      const rechecks=independent?recheckPrevious(debate.rounds.filter(r=>r.round<roundNo),combined):[];
      const reviewContext=rechecks.length?(independentContext(agentContext,independent)??"")+"\nRÉEXAMEN DES AFFIRMATIONS CONTESTÉES ANTÉRIEURES : "+JSON.stringify(rechecks):independentContext(agentContext,independent);
      const redTeam = await modelCaller<Critique>({
        ...cfg.redTeam, system: RED_TEAM_SYSTEM,
        prompt: redTeamPrompt(debate.question, reviewContext, round, debate.rounds.filter(item => item.round < roundNo)),
        schemaName: "red_team_critique", schema: critiqueSchema
      });
      delete redTeam.researchDossier;delete redTeam.researchRechecks;
      if(independent){redTeam.researchDossier=independent;redTeam.researchRechecks=rechecks;}
      validateRedTeamCritique(redTeam, round.architect);
      round = { ...round, redTeam, redTeamCompleted: true };
    } else {
      if (!round.redTeamCompleted) throw new Error("RED_TEAM_STEP_REQUIRED");
      if (round.judge.decision) throw new Error("STEP_ALREADY_COMPLETED");
      const independent=round.redTeam.researchDossier;
      const combined=combineResearch(dossier,independent);
      if(independent)refreshEvidence(round,debate.question,combined);
      const reviewContext=independentContext(agentContext,independent);
      const rawJudge = await modelCaller<JudgeDecision>({
        ...cfg.judge, system: JUDGE_SYSTEM,
        prompt: judgePrompt(debate.question, reviewContext, round, cfg.convergenceScore, debate.rounds.filter(item => item.round < roundNo)),
        schemaName: "judge_decision", schema: judgeSchema
      });
      const arbitrated = applyConvergencePolicy(
        { ...rawJudge, evidenceAudit: round.evidenceAudit },
        round.redTeam.unresolvedQuestions.length,
        round.redTeam.attacks.filter(attack => attack.severity === "critical").length,
        finalRound
      );
      const qa = round.quantitativeAudit;
      round = { ...round, judge: decisionMode(debate.question) === "macroeconomic" ? macroDecision({ ...rawJudge, architectScore: arbitrated.architectScore, redTeamScore: arbitrated.redTeamScore }, round.evidenceAudit ?? auditClaims(round.architect.claims, combined?.observations, true), combined, finalRound) : qa?.applicable && !canDeclareEconomicWinner(qa) ? {
        ...arbitrated, status: finalRound ? "unresolved" : "revise", winner: "neither", confidence: "low",
        decision: "Arbitrage économique suspendu : les données quantitatives obligatoires sont incomplètes ou la comparaison calculée est indisponible.",
        rationale: [...qa.instructions, "Les scores qualitatifs ne permettent pas de désigner un gagnant financier. Aucun gagnant économique ne peut être désigné avant une comparaison déterministe complète."],
        risks: [...(arbitrated.risks ?? []), "Données quantitatives insuffisantes pour départager économiquement les options."],
        tests: [...new Set([...(arbitrated.tests ?? []), ...qa.options.flatMap(option => option.missingInputs.map(input => `Renseigner : ${input} (${option.label})`))])]
      } : arbitrated };
    }
  }
  const rounds = debate.rounds.filter(item => item.round !== roundNo).concat(round).sort((a,b)=>a.round-b.round);
  const updated: Debate = { ...debate, rounds, status: "running" };
  if (role === "judge" && finalRound) {
    updated.finalDecision = round.judge;
    updated.status = round.judge.status === "converged" || round.judge.status === "provisional" ? round.judge.status : "unresolved";
  }
  return updated;
}
