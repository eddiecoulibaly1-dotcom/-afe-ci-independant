#!/usr/bin/env bash
set -euo pipefail

# E14.04: verify workspace scope, empty batches, and batch-size boundaries.
workspace_a="11111111-1111-1111-1111-111111111115"
workspace_b="11111111-1111-1111-1111-111111111116"
empty_workspace="11111111-1111-1111-1111-111111111117"
agent_id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
tmp_error="$(mktemp)"

cleanup() {
  psql -v ON_ERROR_STOP=1 -q -c "DELETE FROM public.afe_agent_events WHERE workspace_id IN ('11111111-1111-1111-1111-111111111115','11111111-1111-1111-1111-111111111116','11111111-1111-1111-1111-111111111117'); DELETE FROM public.afe_agent_missions WHERE workspace_id IN ('11111111-1111-1111-1111-111111111115','11111111-1111-1111-1111-111111111116','11111111-1111-1111-1111-111111111117');" >/dev/null
  rm -f "$tmp_error"
}
trap cleanup EXIT

psql -v ON_ERROR_STOP=1 -q -c "INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after) VALUES
('22222222-2222-2222-2222-222222222250','11111111-1111-1111-1111-111111111115','$agent_id','running','33333333-3333-3333-3333-333333333360',now()-interval '60 seconds',1,3,now()),
('22222222-2222-2222-2222-222222222251','11111111-1111-1111-1111-111111111115','$agent_id','running','33333333-3333-3333-3333-333333333361',now()-interval '60 seconds',1,3,now()),
('22222222-2222-2222-2222-222222222252','11111111-1111-1111-1111-111111111116','$agent_id','running','33333333-3333-3333-3333-333333333362',now()-interval '60 seconds',1,3,now()),
('22222222-2222-2222-2222-222222222253','11111111-1111-1111-1111-111111111116','$agent_id','running','33333333-3333-3333-3333-333333333363',now()-interval '60 seconds',1,3,now());"

reaped_a="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$workspace_a'::uuid,2);")"
if [[ "$(tr -d '[:space:]' <<<"$reaped_a")" != "2" ]]; then
  echo "Workspace A reaper should process exactly two rows; got $reaped_a"
  exit 1
fi

scope_after_a="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT (count(*) FILTER (WHERE workspace_id='11111111-1111-1111-1111-111111111115' AND status='queued'))::text || ':' || (count(*) FILTER (WHERE workspace_id='11111111-1111-1111-1111-111111111116' AND status='running'))::text || ':' || (SELECT count(*) FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111116'); FROM public.afe_agent_missions WHERE workspace_id IN ('11111111-1111-1111-1111-111111111115','11111111-1111-1111-1111-111111111116');")"
if [[ "$scope_after_a" != "2:2:0" ]]; then
  echo "Workspace-scoped reaper changed rows/events outside workspace A; got $scope_after_a"
  exit 1
fi

repeat_a="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$workspace_a'::uuid,2);")"
if [[ "$(tr -d '[:space:]' <<<"$repeat_a")" != "0" ]]; then
  echo "Reaper replay over already recovered workspace A should return 0; got $repeat_a"
  exit 1
fi

reaped_b="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$workspace_b'::uuid,2);")"
if [[ "$(tr -d '[:space:]' <<<"$reaped_b")" != "2" ]]; then
  echo "Workspace B reaper should process exactly two rows; got $reaped_b"
  exit 1
fi

empty_batch="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$empty_workspace'::uuid,2);")"
if [[ "$(tr -d '[:space:]' <<<"$empty_batch")" != "0" ]]; then
  echo "Empty workspace reaper should return 0; got $empty_batch"
  exit 1
fi

for invalid_size in 0 101; do
  if psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$empty_workspace'::uuid,$invalid_size);" >"$tmp_error" 2>&1; then
    echo "Invalid batch size $invalid_size was unexpectedly accepted"
    exit 1
  fi
  if ! grep -q "invalid reaper batch size" "$tmp_error"; then
    echo "Invalid batch size $invalid_size failed for an unexpected reason:"
    cat "$tmp_error"
    exit 1
  fi
done

for valid_size in 1 100; do
  valid_empty="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$empty_workspace'::uuid,$valid_size);")"
  if [[ "$(tr -d '[:space:]' <<<"$valid_empty")" != "0" ]]; then
    echo "Valid batch size $valid_size on an empty workspace should return 0; got $valid_empty"
    exit 1
  fi
done

assertions="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT
  (count(*)=4 AND count(*) FILTER (WHERE status='queued')=4)::text || ':' ||
  bool_and(lease_token IS NULL AND lease_expires_at IS NULL)::text || ':' ||
  bool_and(run_after>now())::text || ':' ||
  (SELECT count(*)=4 FROM public.afe_agent_events WHERE workspace_id IN ('11111111-1111-1111-1111-111111111115','11111111-1111-1111-1111-111111111116'))::text || ':' ||
  (SELECT bool_and(event_count=1) FROM (SELECT mission_id,count(*) event_count FROM public.afe_agent_events WHERE workspace_id IN ('11111111-1111-1111-1111-111111111115','11111111-1111-1111-1111-111111111116') GROUP BY mission_id) e)::text || ':' ||
  (SELECT count(*)=2 FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111115')::text || ':' ||
  (SELECT count(*)=2 FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111116')::text
  FROM public.afe_agent_missions WHERE workspace_id IN ('11111111-1111-1111-1111-111111111115','11111111-1111-1111-1111-111111111116');")"
if [[ "$assertions" != "true:true:true:true:true:true:true" ]]; then
  echo "Workspace isolation, event uniqueness, lease clearing or scheduling assertions failed: $assertions"
  psql -v ON_ERROR_STOP=1 -c "SELECT id,workspace_id,status,run_after,lease_token FROM public.afe_agent_missions WHERE workspace_id IN ('11111111-1111-1111-1111-111111111115','11111111-1111-1111-1111-111111111116'); SELECT workspace_id,mission_id,event_type,payload FROM public.afe_agent_events WHERE workspace_id IN ('11111111-1111-1111-1111-111111111115','11111111-1111-1111-1111-111111111116');"
  exit 1
fi

echo "PASS: reaper workspace scope, repeat/empty behavior, valid batch bounds (1 and 100), and invalid bounds (0 and 101) verified."
echo "PASS: two workspaces were recovered independently; four missions have one event each, leases cleared and future retry schedules."
