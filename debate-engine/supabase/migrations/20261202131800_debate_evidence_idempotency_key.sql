-- AFE-CI Debate Engine: optional atomic idempotency for replayed evidence rows.
-- Existing rows remain untouched; NULL idempotency keys are allowed for legacy records.
begin;

alter table public.debate_evidence
  add column if not exists idempotency_key text;

create unique index if not exists debate_evidence_idempotency_key_uidx
  on public.debate_evidence (idempotency_key);

comment on column public.debate_evidence.idempotency_key is
  'SHA-256 of debate round, claim and source reference; used for atomic replay-safe evidence inserts.';

commit;

-- Rollback (only if no deployment depends on this capability):
-- drop index if exists public.debate_evidence_idempotency_key_uidx;
-- alter table public.debate_evidence drop column if exists idempotency_key;
