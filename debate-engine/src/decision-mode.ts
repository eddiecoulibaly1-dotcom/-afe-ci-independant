import type { JudgeDecision } from "./types.js";
import type { ResearchDossier } from "./public-research.js";
import type { EvidenceAudit } from "./evidence.js";

export type DecisionMode = "macroeconomic" | "financial_comparison" | "general";
export function decisionMode(question:string):DecisionMode {
  const q=question.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  // An explicit commercial/financial comparison still needs the existing gate,
  // even if a country or economic setting is mentioned.
  if(/rentab|roi\b|marge nette|benefice net|prix de vente|cout d'achat|cout de revient|profitabil|cycle d'elevage|taux de mortalite/.test(q))return "financial_comparison";
  if(/politique economique|macroeconom|croissance economique|dette publique|pib\b|pression fiscale|politique budgetaire|developpement economique|industrialisation/.test(q))return "macroeconomic";
  return /cout|prix|budget|rentab|marge|revenu|profit|invest|compar|financ|econom/.test(q)?"financial_comparison":"general";
}
export const MACRO_CRITERIA = "buyerValue = croissance réelle et productivité (15); sellerValue = emploi et qualité de l’emploi (15); coteDIvoireFit = inclusion et redistribution (15); marketplaceLiquidity = soutenabilité dette et finances publiques (15); differentiation = industrialisation et compétitivité (10); trustFraud = risques et résilience (10); technicalFeasibility = faisabilité et institutions (10); acquisition = coût de la vie (5); monetization = mobilisation fiscale (5). Ces clés techniques sont réutilisées pour la compatibilité JSON, pas leurs significations commerciales.";
export function macroGuidance(question:string):string{
  if(decisionMode(question)!=="macroeconomic")return "";
  return "MODE MACROÉCONOMIQUE (prioritaire sur toute consigne financière générique). Aucun calcul de rentabilité avicole, aucun quantitativeOptions obligatoire ; laisser quantitativeOptions vide. Analyser les indicateurs, leurs périmètres, les évolutions, la qualité des emplois et le niveau des prix. Comparer des orientations et scénarios explicitement conditionnels. Toute donnée chiffrée doit être présente dans les claims via son marqueur observationRef ou la citation exacte du dossier, sans présenter les projections comme des observations. Aucun gagnant financier. Critères de l’arbitre : "+MACRO_CRITERIA;
}
export function macroDecision(judge:JudgeDecision,evidence:EvidenceAudit,dossier:ResearchDossier|undefined,finalRound:boolean):JudgeDecision {
  const hasData=Boolean(dossier?.observations.length);
  const blocked=evidence.blocking || dossier?.status!=="complete" || !evidence.records.some(r=>r.status==="supported");
  const prefix="Avis macroéconomique conditionnel (aucun gagnant financier)";
  const content = judge.decision.trim().replace(/^(?:Avis macroéconomique conditionnel \(aucun gagnant financier\)\s*:?\s*)+/i,"").replace(/^(?:provisional|revise|unresolved|converged)$/i,"").trim();
  const supported=evidence.records.filter(r=>r.status==="supported").length;
  const unverified=evidence.records.filter(r=>r.status==="unverified"||r.status==="unsupported").length;
  const unjustified = new Set(evidence.records.filter(r=>r.status==="unverified"||r.status==="unsupported"||r.status==="contradicted").map(r=>r.claimId));
  return {
    ...judge,acceptedClaims:judge.acceptedClaims.filter(id=>!unjustified.has(id)),decisionMode:"macroeconomic",evidenceAudit:evidence,
    status:finalRound?(hasData?"provisional":"unresolved"):"revise",
    winner:"neither", confidence:blocked?"low":"moderate",
    decision: hasData ? prefix+(content?" : "+content:"") : "Analyse macroéconomique non concluante : aucune donnée publique récupérée et vérifiable. Rechercher les données manquantes avant de rendre un verdict.",
    rationale: hasData ? [...judge.rationale,`Audit des affirmations : ${supported} publication(s) vérifiée(s), ${unverified} affirmation(s) sans preuve vérifiée. Les interprétations narratives ne sont pas certifiées par cet audit.`,"Les notes sont qualitatives et ne sont ni un rendement ni une preuve de causalité. Les projections restent conditionnelles."] : ["Aucune preuve documentaire récupérée. Le moteur ne reprend pas un verdict non étayé."],
    risks:[...(judge.risks??[]),...(dossier?.gaps??[])],
    nextRoundObjective:finalRound?undefined:(judge.nextRoundObjective?.trim()||"Répondre aux objections précédentes, corriger les faits non vérifiés, comparer les périodes disponibles et proposer des mesures évaluables avant le verdict."),
    tests:[...new Set([...(judge.tests??[]),...evidence.nextTests,...(dossier?.gaps??[])])]
  };
}
