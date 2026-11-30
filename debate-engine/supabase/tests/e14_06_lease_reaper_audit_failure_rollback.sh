#!/usr/bin/env bash
set -euo pipefail

# E14.06: failure of the reaper audit INSERT must roll back the mission UPDATE.
workspace_id="11111111-1111-1111-1111-111111111119"
agent_id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
mission_id="22222222-2222-2222-2222-222222222270"
lease_id="33333333-3333-3333-3333-333333333380"
error_file="$(mktemp)"

cleanup() {
  psql -v ON_ERROR_STOP=1 -q -c "DROP TRIGGER IF EXISTS e14_06_reject_reaper_audit ON public.afe_agent_events; DROP FUNCTION IF EXISTS public.e14_06_reject_reaper_audit(); DELETE FROM public.afe_agent_events WHERE workspace_id='$workspace_id'; DELETE FROM public.afe_agent_missions WHERE workspace_id='$workspace_id';" >/dev/null || true
  rm -f "$error_file"
}
trap cleanup EXIT

psql -v ON_ERROR_STOP=1 -q -c "INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after) VALUES('$mission_id','$workspace_id','$agent_id','running','$lease_id',now()-interval '60 seconds',1,3,now());"

psql -v ON_ERROR_STOP=1 -q -c "CREATE FUNCTION public.e14_06_reject_reaper_audit() RETURNS trigger LANGUAGE plpgsql AS \$\$
BEGIN
  IF NEW.workspace_id='$workspace_id' AND NEW.mission_id='$mission_id' AND NEW.event_type IN ('mission.lease_expired_retry_scheduled','mission.lease_expired_failed') THEN
    RAISE EXCEPTION 'E14.06 injected reaper audit insert failure';
  END IF;
  RETURN NEW;
END
\$\$; CREATE TRIGGER e14_06_reject_reaper_audit BEFORE INSERT ON public.afe_agent_events FOR EACH ROW EXECUTE FUNCTION public.e14_06_reject_reaper_audit();"

if psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$workspace_id'::uuid,10);" >"$error_file" 2>&1; then
  echo "ERROR: reaper unexpectedly succeeded while audit insertion was forced to fail"
  exit 1
fi
if ! grep -q "E14.06 injected reaper audit insert failure" "$error_file"; then
  echo "ERROR: failure occurred for an unexpected reason:"
  cat "$error_file"
  exit 1
fi

rollback_assert="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT
  (status='running' AND lease_token='$lease_id'::uuid AND lease_expires_at<now() AND attempt_count=1 AND max_attempts=3 AND failure_code IS NULL)::text || ':' ||
  (SELECT count(*)=0 FROM public.afe_agent_events WHERE workspace_id='$workspace_id' AND mission_id='$mission_id')::text
FROM public.afe_agent_missions WHERE workspace_id='$workspace_id' AND id='$mission_id';")"
if [[ "$rollback_assert" != "true:true" ]]; then
  echo "ERROR: reaper audit failure did not roll back mission state and event insertion: $rollback_assert"
  psql -v ON_ERROR_STOP=1 -c "SELECT * FROM public.afe_agent_missions WHERE workspace_id='$workspace_id'; SELECT * FROM public.afe_agent_events WHERE workspace_id='$workspace_id';"
  exit 1
fi

psql -v ON_ERROR_STOP=1 -q -c "DROP TRIGGER e14_06_reject_reaper_audit ON public.afe_agent_events; DROP FUNCTION public.e14_06_reject_reaper_audit();"

recovered="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$workspace_id'::uuid,10);")"
if [[ "$(tr -d '[:space:]' <<<"$recovered")" != "1" ]]; then
  echo "ERROR: recovery after removing audit failure should reap exactly one mission; got $recovered"
  exit 1
fi

replay="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$workspace_id'::uuid,10);")"
if [[ "$(tr -d '[:space:]' <<<"$replay")" != "0" ]]; then
  echo "ERROR: recovered mission should not be reaped again; got $replay"
  exit 1
fi

recovery_assert="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT
  (m.status='queued' AND m.lease_token IS NULL AND m.lease_expires_at IS NULL AND m.run_after>now())::text || ':' ||
  (e.event_type='mission.lease_expired_retry_scheduled' AND e.payload->>'recoveredStatus'='queued' AND (e.payload->>'runAfter')::timestamptz=m.run_after)::text || ':' ||
  (SELECT count(*)=1 FROM public.afe_agent_events WHERE workspace_id='$workspace_id' AND mission_id='$mission_id')
FROM public.afe_agent_missions m JOIN public.afe_agent_events e ON e.workspace_id=m.workspace_id AND e.mission_id=m.id
WHERE m.workspace_id='$workspace_id' AND m.id='$mission_id';")"
if [[ "$recovery_assert" != "true:true:true" ]]; then
  echo "ERROR: successful retry recovery after rollback failed consistency assertions: $recovery_assert"
  exit 1
fi

echo "PASS: audit insert failure rolled back mission state and left no event."
echo "PASS: recovery after removing failure reaped exactly one mission, then replay returned 0."
echo "PASS: persisted mission and single recovery event are consistent."
