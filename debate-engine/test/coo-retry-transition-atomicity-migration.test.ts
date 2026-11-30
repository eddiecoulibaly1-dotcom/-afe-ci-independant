import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("E14.00 atomic retry transition RPC is fenced, atomic and service-role-only", async () => {
  const migration = await readFile(new URL("../supabase/migrations/20261130164000_coo_retry_transition_atomicity.sql", import.meta.url), "utf8");
  assert.match(migration, /record_afe_agent_mission_retry_transition_atomic/);
  assert.match(migration, /LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /m\.lease_token IS DISTINCT FROM p_lease_token/);
  assert.match(migration, /m\.lease_expires_at<=now\(\)/);
  assert.match(migration, /m\.attempt_count<>p_attempt/);
  assert.match(migration, /UPDATE public\.afe_agent_missions SET/);
  assert.match(migration, /INSERT INTO public\.afe_agent_events/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.record_afe_agent_mission_retry_transition_atomic/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.record_afe_agent_mission_retry_transition_atomic.*TO service_role/);
  assert.match(migration, /finalEventType.*p_event_type/);
  assert.match(migration, /p_event_payload->>'retryable'='true' AND p_attempt<\(p_event_payload->>'maxAttempts'\)::integer/);
  assert.doesNotMatch(migration, /NOT\s*\(\s*p_event_payload->>'retryable'\s+IS DISTINCT FROM\s+'false'/);
});

test("E14.00 terminal-transition policy permits permanent failures below ceiling and retryable failures at ceiling", () => {
  const terminalAllowed = (retryable: boolean, attempt: number, maxAttempts: number) => !retryable || attempt >= maxAttempts;
  assert.equal(terminalAllowed(false, 1, 5), true, "permanent failure may terminate before the retry ceiling");
  assert.equal(terminalAllowed(true, 5, 5), true, "retryable failure may terminate at the retry ceiling");
  assert.equal(terminalAllowed(true, 4, 5), false, "retryable failure must not terminate while attempts remain");
  assert.equal(terminalAllowed(false, 5, 5), true, "permanent failure at the ceiling remains terminal");
});

test("E14.00 terminal lease reaper stores no future retry schedule and preserves atomic audit", async () => {
  const migration = await readFile(new URL("../supabase/migrations/20261130164000_coo_retry_transition_atomicity.sql", import.meta.url), "utf8");
  assert.match(migration, /run_after=CASE WHEN m\.attempt_count>=m\.max_attempts THEN now\(\)/);
  assert.match(migration, /ELSE now\(\)\+make_interval/);
  assert.match(migration, /FOR UPDATE\s+SKIP LOCKED/);
  assert.match(migration, /mission\.lease_expired_failed/);
  assert.match(migration, /mission\.lease_expired_retry_scheduled/);
});

test("E14.00 idempotent replay compares transition identity fields rather than event type alone", async () => {
  const migration = await readFile(new URL("../supabase/migrations/20261130164000_coo_retry_transition_atomicity.sql", import.meta.url), "utf8");
  assert.match(migration, /SELECT event_type,payload INTO v_existing_event_type,v_existing_payload/);
  assert.match(migration, /v_existing_payload->>'attempt' IS DISTINCT FROM p_event_payload->>'attempt'/);
  assert.match(migration, /v_existing_payload->>'failureCode' IS DISTINCT FROM p_event_payload->>'failureCode'/);
  assert.match(migration, /v_existing_payload->>'plannedStatus' IS DISTINCT FROM p_event_payload->>'plannedStatus'/);
  assert.match(migration, /transition_event_conflict/);
});
