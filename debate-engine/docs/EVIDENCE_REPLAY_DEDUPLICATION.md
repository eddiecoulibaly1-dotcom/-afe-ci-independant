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
