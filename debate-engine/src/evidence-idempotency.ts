import { createHash } from "node:crypto";

export type DebateEvidenceReplayRow = {
  round_id: string | null;
  url: string | null;
  metadata?: unknown;
};

/** Stable database uniqueness key for one debate-round/claim/source tuple. */
export function debateEvidenceIdempotencyKey(roundId: string, claimId: string, sourceRef: string): string {
  const parts = [roundId, claimId, sourceRef].map(value => value.trim());
  if (parts.some(value => !value)) throw new Error("Debate evidence idempotency identity is incomplete.");
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Recognize only the expected missing-column response; other DB failures must fail closed. */
export function isMissingDebateEvidenceIdempotencyColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:42703|PGRST204|column[^\\n]*idempotency_key[^\\n]*does not exist|could not find[^\\n]*idempotency_key)/i.test(message);
}

function metadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function evidenceScopeKey(roundId: string, claimId: string): string {
  return JSON.stringify([roundId, claimId]);
}

function evidenceIdentityKey(roundId: string, claimId: string, sourceRef: string): string {
  return JSON.stringify([roundId, claimId, sourceRef]);
}

/**
 * Select evidence rows not already persisted for the same debate round, claim and source.
 * Legacy rows without a recoverable source reference conservatively suppress new rows for
 * that claim in the round, avoiding duplicate inserts when the old reference was discarded.
 */
export function selectMissingDebateEvidenceRows<T extends DebateEvidenceReplayRow>(
  candidates: T[],
  existing: DebateEvidenceReplayRow[]
): T[] {
  const existingKeys = new Set<string>();
  const legacyClaimScopes = new Set<string>();

  for (const row of existing) {
    const roundId = nonEmptyString(row.round_id);
    const metadata = metadataRecord(row.metadata);
    const claimId = nonEmptyString(metadata.claim_id);
    if (!roundId || !claimId) continue;

    const sourceRef = nonEmptyString(metadata.source_ref) ?? nonEmptyString(row.url);
    if (sourceRef) existingKeys.add(evidenceIdentityKey(roundId, claimId, sourceRef));
    else legacyClaimScopes.add(evidenceScopeKey(roundId, claimId));
  }

  const seen = new Set<string>();
  return candidates.filter(candidate => {
    const roundId = nonEmptyString(candidate.round_id);
    const metadata = metadataRecord(candidate.metadata);
    const claimId = nonEmptyString(metadata.claim_id);
    const sourceRef = nonEmptyString(metadata.source_ref);
    if (!roundId || !claimId || !sourceRef) {
      throw new Error("Debate evidence replay identity is incomplete.");
    }

    const scopeKey = evidenceScopeKey(roundId, claimId);
    const identityKey = evidenceIdentityKey(roundId, claimId, sourceRef);
    if (legacyClaimScopes.has(scopeKey) || existingKeys.has(identityKey) || seen.has(identityKey)) return false;
    seen.add(identityKey);
    return true;
  });
}
