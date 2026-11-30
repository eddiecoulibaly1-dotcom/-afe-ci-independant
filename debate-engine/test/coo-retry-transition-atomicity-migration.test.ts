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
  assert.match(migration, /finalEventType.*p_event_type/);\n  assert.match(migration, /p_event_payload->>\\'retryable\\' IS DISTINCT FROM \\'false\\'/);
});

test("E14.00 terminal lease reaper stores no future retry schedule and preserves atomic audit", async () => {
  const migration = await readFile(new URL("../supabase/migrations/20261130164000_coo_retry_transition_atomicity.sql", import.meta.url), "utf8");
  assert.match(migration, /run_after=CASE WHEN m\.attempt_count>=m\.max_attempts THEN now\(\)/);
  assert.match(migration, /ELSE now\(\)\+make_interval/);
  assert.match(migration, /FOR UPDATE\s+SKIP LOCKED/);
  assert.match(migration, /mission\.lease_expired_failed/);
  assert.match(migration, /mission\.lease_expired_retry_scheduled/);
});
