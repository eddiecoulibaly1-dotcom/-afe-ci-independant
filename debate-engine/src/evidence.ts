import type { PublicObservation } from "./public-research.js";
import type { Claim } from "./types.js";

export type EvidenceStatus = "supported" | "unsupported" | "unverified" | "contradicted" | "not_required";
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

function impactForClaim(claim: Claim): EvidenceImpact {
  if (claim.type === "fact") return "high";
  if (claim.type === "hypothesis" && claim.confidence >= 0.7) return "high";
  if (claim.type === "hypothesis") return "medium";
  return "low";
}

export function auditClaims(claims: Claim[], observations: readonly PublicObservation[] = []): EvidenceAudit {
  const records: EvidenceRecord[] = claims.map((claim) => {
    const refs = (claim.evidenceRefs ?? []).map((ref) => ref.trim()).filter(Boolean);
    const impact = impactForClaim(claim);

    if (claim.type === "opinion" || !claim.evidenceRequired) {
      return {
        claimId: claim.id,
        classification: claim.type,
        status: "not_required",
        evidenceRefs: refs,
        rationale: "Cette affirmation est une opinion ou ne nécessite explicitement pas de preuve externe.",
        confidence: claim.confidence,
        impact: "low"
      };
    }

    // Only the exact, server-retrieved observation is verified; a citation alone
    // cannot establish a paraphrase, inference, different year or altered number.
    const matched = claim.type === "fact" && refs.length === 1 &&
      observations.some(o => o.url === refs[0] && o.statement === claim.statement);
    if (matched) return {
      claimId: claim.id, classification: claim.type, status: "supported",
      evidenceRefs: refs, rationale: "Observation statistique retrouvée dans la réponse de la source officielle. Source unique, sans recoupement indépendant.",
      confidence: 0.8, impact
    };

    if (refs.length === 0) {
      return {
        claimId: claim.id,
        classification: claim.type,
        status: "unsupported",
        evidenceRefs: [],
        rationale: "Aucune référence justificative exploitable n'a été fournie. Cette affirmation ne peut pas être considérée comme un fait établi.",
        confidence: 0,
        impact
      };
    }

    return {
      claimId: claim.id,
      classification: claim.type,
      status: "unverified",
      evidenceRefs: refs,
      rationale: "Une ou plusieurs références sont déclarées, mais leur contenu et leur capacité à étayer l'affirmation n'ont pas été vérifiés.",
      confidence: 0,
      impact
    };
  });

  const unresolved = records.filter((record) => record.status === "unsupported" || record.status === "unverified");
  const unsupportedCriticalClaims = unresolved.filter((record) => record.impact === "critical").map((record) => record.claimId);
  const unsupportedHighImpactClaims = unresolved.filter((record) => record.impact === "high").map((record) => record.claimId);
  const scored = records.filter(record => record.status !== "not_required");
  const confidence = scored.length === 0 ? 0 : scored.reduce((sum, record) => sum + record.confidence, 0) / scored.length;

  return {
    records,
    unsupportedCriticalClaims: [...new Set(unsupportedCriticalClaims)],
    unsupportedHighImpactClaims: [...new Set(unsupportedHighImpactClaims)],
    confidence,
    blocking: unsupportedCriticalClaims.length > 0 || unsupportedHighImpactClaims.length > 0,
    nextTests: unresolved.map((record) => record.status === "unverified"
      ? `Examiner les sources déclarées et vérifier si elles étayent l'affirmation ${record.claimId}.`
      : `Obtenir une référence exploitable pour l'affirmation ${record.claimId}.`)
  };
}
