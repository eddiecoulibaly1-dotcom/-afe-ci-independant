# Debate Engine evidence replay deduplication

saveDebateToSupabase previously inserted every evidence reference each time a debate snapshot was saved. Unlike rounds, events, hypotheses and final decisions, evidence rows were not checked before insertion. Re-saving or retrying a completed round could therefore append duplicate evidence records.

## Change

- Persist the original evidence reference in metadata.source_ref.
- Read evidence already stored for the current debate round.
- Deduplicate by (round_id, metadata.claim_id, metadata.source_ref) before inserting.
- Deduplicate repeated references within the same batch.
- Preserve compatibility with legacy URL rows.
- For legacy non-URL rows whose original reference was discarded, conservatively suppress further evidence for that claim/round rather than create duplicates.

## Explicit limitation

This closes sequential replay duplication. The read-before-insert sequence is not atomic across concurrent workers; a database uniqueness constraint or an atomic RPC is still required for distributed race-proof idempotence. No migration was applied or prepared for execution because existing duplicate data has not been audited and Preview database isolation is not confirmed.

No live Supabase write or provider call was performed.


## Concurrent replay protection

An additive migration now prepares a nullable `idempotency_key` column and a unique index. New evidence rows use a SHA-256 key derived from round, claim and source reference. When the column is available, persistence uses `ON CONFLICT DO NOTHING` through PostgREST, so concurrent retries converge on one row. If the migration has not been applied, the application detects only the expected missing-column response and retains the existing sequential read-before-write fallback; unrelated database errors still fail closed.

The migration is prepared but **not applied**. Preview/test database isolation has not been confirmed. Apply it only after that isolation is verified; no production database was touched.
