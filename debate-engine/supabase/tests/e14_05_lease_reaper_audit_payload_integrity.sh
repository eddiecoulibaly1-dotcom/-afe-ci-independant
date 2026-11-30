#!/usr/bin/env bash
set -euo pipefail

# E14.05: validate the lease-reaper audit payload against the persisted mission state.
workspace_id="11111111-1111-1111-1111-111111111118"
agent_id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"

cleanup() {
  psql -v ON_ERROR_STOP=1 -q -c "DELETE FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111118'; DELETE FROM public.afe_agent_missions WHERE workspace_id='11111111-1111-1111-1111-111111111118';" >/dev/null
}
trap cleanup EXIT

psql -v ON_ERROR_STOP=1 -q -c "INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after) VALUES
('22222222-2222-2222-2222-222222222260','11111111-1111-1111-1111-111111111118','$agent_id','running','33333333-3333-3333-3333-333333333370',now()-interval '60 seconds',2,4,now()),
('22222222-2222-2222-2222-222222222261','11111111-1111-1111-1111-111111111118','$agent_id','running','33333333-3333-3333-3333-333333333371',now()-interval '60 seconds',4,4,now());"

reaped="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$workspace_id'::uuid,2);")"
if [[ "$(tr -d '[:space:]' <<<"$reaped")" != "2" ]]; then
  echo "Expected the audit fixture reaper to recover both missions; got $reaped"
  exit 1
fi

retry_assert="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT
  (m.status='queued' AND m.attempt_count=2 AND m.max_attempts=4 AND m.failure_code='WORKER_LEASE_EXPIRED' AND m.failure_message IS NOT NULL AND m.lease_token IS NULL AND m.lease_expires_at IS NULL AND m.run_after>now()+interval '25 seconds' AND m.run_after<=now()+interval '35 seconds')::text || ':' ||
  (e.event_type='mission.lease_expired_retry_scheduled' AND e.actor_type='worker' AND e.agent_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid AND e.payload->>'attempt'='2' AND e.payload->>'maxAttempts'='4' AND e.payload->>'recoveredStatus'='queued' AND (e.payload->>'runAfter')::timestamptz=m.run_after AND NOT (e.payload ? 'leaseToken') AND NOT (e.payload ? 'lease_token'))::text || ':' ||
  (SELECT count(*)=1 FROM public.afe_agent_events WHERE mission_id=m.id)
FROM public.afe_agent_missions m JOIN public.afe_agent_events e ON e.mission_id=m.id AND e.workspace_id=m.workspace_id
WHERE m.id='22222222-2222-2222-2222-222222222260' AND m.workspace_id='11111111-1111-1111-1111-111111111118';")"
if [[ "$retry_assert" != "true:true:true" ]]; then
  echo "Retry recovery audit/state payload mismatch: $retry_assert"
  psql -v ON_ERROR_STOP=1 -c "SELECT * FROM public.afe_agent_missions WHERE workspace_id='11111111-1111-1111-1111-111111111118'; SELECT * FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111118';"
  exit 1
fi

terminal_assert="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT
  (m.status='failed' AND m.attempt_count=4 AND m.max_attempts=4 AND m.failure_code='WORKER_LEASE_EXPIRED' AND m.failure_message IS NOT NULL AND m.lease_token IS NULL AND m.lease_expires_at IS NULL AND m.run_after<=now())::text || ':' ||
  (e.event_type='mission.lease_expired_failed' AND e.actor_type='worker' AND e.agent_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid AND e.payload->>'attempt'='4' AND e.payload->>'maxAttempts'='4' AND e.payload->>'recoveredStatus'='failed' AND (e.payload->>'runAfter')::timestamptz=m.run_after AND NOT (e.payload ? 'leaseToken') AND NOT (e.payload ? 'lease_token'))::text || ':' ||
  (SELECT count(*)=1 FROM public.afe_agent_events WHERE mission_id=m.id)
FROM public.afe_agent_missions m JOIN public.afe_agent_events e ON e.mission_id=m.id AND e.workspace_id=m.workspace_id
WHERE m.id='22222222-2222-2222-2222-222222222261' AND m.workspace_id='11111111-1111-1111-1111-111111111118';")"
if [[ "$terminal_assert" != "true:true:true" ]]; then
  echo "Terminal recovery audit/state payload mismatch: $terminal_assert"
  psql -v ON_ERROR_STOP=1 -c "SELECT * FROM public.afe_agent_missions WHERE workspace_id='11111111-1111-1111-1111-111111111118'; SELECT * FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111118';"
  exit 1
fi

echo "PASS: reaper recovery events match mission state, attempts, schedules, failure code and workspace; one event per mission, no lease token in audit payload."
echo "PASS: retryable mission preserved attempt 2 with bounded future backoff; terminal attempt 4 failed with run_after<=now()."
