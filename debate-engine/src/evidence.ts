import type { Claim } from "./types.js";

export type EvidenceStatus = "supported" | "unsupported" | "not_required";
export type ClaimClassification = "fact" | "hypothesis" | "opinion";
export type EvidenceImpact = "low" | "medium" | "high" | "critical";

export interface EvidenceRecord {
  claimId: string;
  classification: ClaimClassification;
  status: EvidenceStatus;
  evidenceRefs: string[];
  rationale: string;
  confidence: number;
  impact: EvidenceImpact;
}

export interface EvidenceAudit {
  records: EvidenceRecord[];
  unsupportedCriticalClaims: string[];
  unsupportedHighImpactClaims: string[];
  confidence: number;
  blocking: boolean;
  nextTests: string[];
}

function impactForClaim(claim: Claim, confidenceValid: boolean): EvidenceImpact {
  if (claim.type === "fact") return "high";
  // Invalid model confidence must never downgrade a hypothesis to medium impact.
  if (claim.type === "hypothesis" && (!confidenceValid || claim.confidence >= 0.7)) return "high";
  if (claim.type === "hypothesis") return "medium";
  return "low";
}

export function auditClaims(claims: Claim[]): EvidenceAudit {
  const records: EvidenceRecord[] = claims.map((claim) => {
    const rawRefs: unknown = claim.evidenceRefs;
    const refs = Array.isArray(rawRefs)
      ? [...new Set(rawRefs
          .filter((ref): ref is string => typeof ref === "string")
          .map(ref => ref.trim())
          .filter(ref => ref.length > 0))]
      : [];
    const rawConfidence: unknown = claim.confidence;
    const confidenceValid = typeof rawConfidence === "number" &&
      Number.isFinite(rawConfidence) && rawConfidence >= 0 && rawConfidence <= 1;
    const confidence = confidenceValid ? rawConfidence as number : 0;
    const impact = impactForClaim(claim, confidenceValid);

    if (claim.type === "opinion" || !claim.evidenceRequired) {
      return {
        claimId: claim.id,
        classification: claim.type,
        status: "not_required",
        evidenceRefs: refs,
        rationale: "Cette affirmation est une opinion ou ne nécessite explicitement pas de preuve externe.",
        confidence,
        impact: "low"
      };
    }

    if (!confidenceValid) {
      return {
        claimId: claim.id,
        classification: claim.type,
        status: "unsupported",
        evidenceRefs: refs,
        rationale: "Le niveau de confiance fourni est invalide : il doit être un nombre fini compris entre 0 et 1.",
        confidence: 0,
        impact
      };
    }

    if (refs.length === 0) {
      return {
        claimId: claim.id,
        classification: claim.type,
        status: "unsupported",
        evidenceRefs: [],
        rationale: "Aucune référence justificative n'a été fournie. Cette affirmation ne peut pas être considérée comme un fait établi.",
        confidence: 0,
        impact
      };
    }

    return {
      claimId: claim.id,
      classification: claim.type,
      status: "supported",
      evidenceRefs: refs,
      rationale: "La proposition déclare des références justificatives ; leur vérification externe reste une étape distincte.",
      confidence,
      impact
    };
  });

  const unsupported = records.filter((record) => record.status === "unsupported");
  const unsupportedCriticalClaims = unsupported.filter((record) => record.impact === "critical").map((record) => record.claimId);
  const unsupportedHighImpactClaims = unsupported.filter((record) => record.impact === "high").map((record) => record.claimId);
  const scored = records.filter((record) => record.status !== "not_required");
  const confidence = scored.length === 0
    ? 1
    : scored.reduce((sum, record) => sum + record.confidence, 0) / scored.length;

  return {
    records,
    unsupportedCriticalClaims: [...new Set(unsupportedCriticalClaims)],
    unsupportedHighImpactClaims: [...new Set(unsupportedHighImpactClaims)],
    confidence,
    blocking: unsupportedCriticalClaims.length > 0 || unsupportedHighImpactClaims.length > 0,
    nextTests: unsupported.map((record) => `Obtenir ou vérifier une preuve pour l'affirmation ${record.claimId}.`)
  };
}
