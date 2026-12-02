-- Add a nullable idempotency key for replay-safe debate event persistence.
-- Existing rows remain unchanged (NULL keys are permitted by PostgreSQL unique indexes).
begin;

alter table public.debate_events
  add column if not exists idempotency_key text;

create unique index if not exists debate_events_idempotency_key_uidx
  on public.debate_events (idempotency_key);

comment on column public.debate_events.idempotency_key is
  'Deterministic key for one debate/round/event-type/actor tuple; used to make replay inserts idempotent.';

commit;

-- Rollback:
-- drop index if exists public.debate_events_idempotency_key_uidx;
-- alter table public.debate_events drop column if exists idempotency_key;
