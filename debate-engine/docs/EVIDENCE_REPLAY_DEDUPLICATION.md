# Debate Engine evidence replay deduplication

saveDebateToSupabase previously inserted every evidence reference each time a debate snapshot was saved. Evidence rows and debate event rows were previously protected only by read-before-write checks. Re-saving or retrying a completed round could therefore append duplicate records when two workers passed those checks concurrently.

## Change

- Persist the original evidence reference in metadata.source_ref.
- Read evidence already stored for the current debate round.
- Deduplicate by (round_id, metadata.claim_id, metadata.source_ref) before inserting.
- Deduplicate repeated references within the same batch.
- Preserve compatibility with legacy URL rows.
- For legacy non-URL rows whose original reference was discarded, conservatively suppress further evidence for that claim/round rather than create duplicates.

## Explicit limitation

Without the migration, the legacy read-before-insert fallback closes sequential replay duplication but is not atomic across concurrent workers. With the prepared unique-key migrations applied on an isolated Preview/test database, the upsert paths enforce distributed replay idempotency. The additive unique-key migrations are prepared but not applied. Historical rows keep NULL idempotency keys; application still requires an isolated Preview/test database and a pre-application duplicate/schema audit.

No live Supabase write or provider call was performed.


## Concurrent replay protection

An additive migration now prepares a nullable `idempotency_key` column and a unique index. New evidence rows use a SHA-256 key derived from round, claim and source reference. When the column is available, persistence uses `ON CONFLICT DO NOTHING` through PostgREST, so concurrent retries converge on one row. If the migration has not been applied, the application detects only the expected missing-column response and retains the existing sequential read-before-write fallback; unrelated database errors still fail closed.

The migration is prepared but **not applied**. Preview/test database isolation has not been confirmed. Apply it only after that isolation is verified; no production database was touched.


## Debate event replay protection

The same persistence boundary now protects the four round event types (architect proposal, evidence audit, Red Team critique and Judge decision). Each event receives a deterministic SHA-256 key scoped to debate, round, event type and actor. When the additive `debate_events.idempotency_key` migration is available, the store uses a unique-key upsert with `ON CONFLICT DO NOTHING`. If the column is absent, it detects only the expected schema-cache error and keeps the legacy sequential read-before-write fallback.

The new migration is **prepared but not applied**. The unique index is safe for existing rows because the new nullable column remains NULL on historical records. It still requires a confirmed isolated Preview/test database before application. No production database was touched.


## Same-process concurrency guard

The persistence entry point now serializes overlapping saves for the same debate ID inside one Node.js process. This prevents two requests handled by the same worker instance from both passing the legacy read-before-write check at once. Different debate IDs remain independent, and a failed save releases the queue for a retry.

This is deliberately not described as distributed locking: separate serverless instances or regions do not share this in-memory queue. The nullable unique-key migration remains the required cross-worker/database guarantee and is still prepared but not applied until an isolated Preview/test database is confirmed.
