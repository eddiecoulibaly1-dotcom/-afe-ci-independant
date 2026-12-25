import { assertClaims } from "./debate-agent-kernel.js";
import type { Claim } from "./types.js";

export type EvidenceStatus = "supported" | "unsupported" | "not_required";
export type ClaimClassification = "fact" | "hypothesis" | "opinion";
export type EvidenceImpact = "low" | "medium" | "high" | "critical";

export interface EvidenceRecord {
  claimId: string;
  classification: ClaimClassification;
  status: EvidenceStatus;
  evidenceRefs: string[];
  /** Explicit provenance state; legacy status remains fail-closed for existing readers. */
  referenceStatus?: "not_required" | "missing" | "declared_unverified";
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

export function auditClaims(claims: Claim[]): EvidenceAudit {
  assertClaims(claims);
  const records: EvidenceRecord[] = claims.map((claim) => {
    const refs = claim.evidenceRefs ?? [];
    const impact = impactForClaim(claim);

    if (claim.type === "opinion" || (claim.type === "hypothesis" && !claim.evidenceRequired && claim.confidence < 0.7)) {
      return {
        claimId: claim.id,
        classification: claim.type,
        status: "not_required",
        referenceStatus: "not_required",
        evidenceRefs: refs,
        rationale: "Cette affirmation est une opinion ou ne nécessite explicitement pas de preuve externe.",
        confidence: claim.confidence,
        impact: "low"
      };
    }

    if (refs.length === 0) {
      return {
        claimId: claim.id,
        classification: claim.type,
        status: "unsupported",
        referenceStatus: "missing",
        evidenceRefs: [],
        rationale: "Aucune référence justificative n'a été fournie. Cette affirmation ne peut pas être considérée comme un fait établi.",
        confidence: 0,
        impact
      };
    }

    return {
      claimId: claim.id,
      classification: claim.type,
      status: "unsupported",
      referenceStatus: "declared_unverified",
      evidenceRefs: refs,
      rationale: "Références déclarées, mais ni provenance ni contenu vérifiés indépendamment. Ce sont des pistes, non des preuves établies.",
      confidence: 0,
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
    nextTests: unsupported.map((record) => record.referenceStatus === "declared_unverified"
      ? `Examiner indépendamment la source déclarée pour l’affirmation ${record.claimId}.`
      : `Obtenir une référence exploitable pour l’affirmation ${record.claimId}.`)
  };
}
