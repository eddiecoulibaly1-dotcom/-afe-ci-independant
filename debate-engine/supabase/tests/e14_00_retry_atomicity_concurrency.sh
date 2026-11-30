#!/usr/bin/env bash
set -euo pipefail

workspace_id="11111111-1111-1111-1111-111111111111"
agent_id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
mission_id="22222222-2222-2222-2222-222222222230"
lease_id="33333333-3333-3333-3333-333333333342"
transition_id="e14-concurrent-transition-0001"
run_after="2099-01-01T00:00:00Z"
tmp_a="$(mktemp)"
tmp_b="$(mktemp)"

cleanup() {
  psql -v ON_ERROR_STOP=1 -q -c "DELETE FROM public.afe_agent_events WHERE mission_id='${mission_id}'; DELETE FROM public.afe_agent_missions WHERE id='${mission_id}';" >/dev/null
  rm -f "$tmp_a" "$tmp_b"
}
trap cleanup EXIT

psql -v ON_ERROR_STOP=1 -q -c "INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after) VALUES('${mission_id}','${workspace_id}','${agent_id}','running','${lease_id}',now()+interval '2 minutes',1,3,now());"

sql="SELECT public.record_afe_agent_mission_retry_transition_atomic('${workspace_id}'::uuid,'${mission_id}'::uuid,'${lease_id}'::uuid,1,'queued','CONCURRENT_TEST','parallel retry test','${run_after}'::timestamptz,'mission.retry_scheduled',jsonb_build_object('transitionId','${transition_id}','attempt',1,'maxAttempts',3,'failureCode','CONCURRENT_TEST','retryable',true,'plannedStatus','queued','plannedRunAfter','${run_after}','finalEventType','mission.retry_scheduled'));"

psql -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$tmp_a" &
pid_a=$!
psql -v ON_ERROR_STOP=1 -qAt -c "$sql" >"$tmp_b" &
pid_b=$!
wait "$pid_a"
wait "$pid_b"

if ! grep -q '"committed": true' "$tmp_a" || ! grep -q '"committed": true' "$tmp_b"; then
  echo "Both concurrent RPC callers must observe committed=true."
  cat "$tmp_a" "$tmp_b"
  exit 1
fi

count="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT count(*) FROM public.afe_agent_events WHERE mission_id='${mission_id}' AND event_type='mission.retry_scheduled' AND payload->>'transitionId'='${transition_id}';")"
status="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT status || ':' || (lease_token IS NULL)::text FROM public.afe_agent_missions WHERE id='${mission_id}';")"
if [[ "$count" != "1" || "$status" != "queued:true" ]]; then
  echo "Concurrent retry integrity assertion failed: events=$count status=$status"
  cat "$tmp_a" "$tmp_b"
  exit 1
fi

echo "PASS: concurrent duplicate RPCs commit exactly one retry transition and one final event."
echo "Caller A: $(cat "$tmp_a")"
echo "Caller B: $(cat "$tmp_b")"
