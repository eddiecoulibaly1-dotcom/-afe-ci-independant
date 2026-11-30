#!/usr/bin/env bash
set -euo pipefail

# E14.03: race two actual lease-reaper RPCs against five isolated expired leases.
workspace_id="11111111-1111-1111-1111-111111111114"
agent_id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
tmp_a="$(mktemp)"
tmp_b="$(mktemp)"

cleanup() {
  psql -v ON_ERROR_STOP=1 -q -c "DROP TRIGGER IF EXISTS e14_03_slow_reaper_updates ON public.afe_agent_missions; DROP FUNCTION IF EXISTS public.e14_03_slow_reaper_update(); DELETE FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111114'; DELETE FROM public.afe_agent_missions WHERE workspace_id='11111111-1111-1111-1111-111111111114';" >/dev/null
  rm -f "$tmp_a" "$tmp_b"
}
trap cleanup EXIT

psql -v ON_ERROR_STOP=1 -q -c "CREATE FUNCTION public.e14_03_slow_reaper_update() RETURNS trigger LANGUAGE plpgsql AS \$\$
BEGIN
  IF NEW.workspace_id='11111111-1111-1111-1111-111111111114'::uuid AND OLD.status='running' AND NEW.status IN ('queued','failed') THEN
    PERFORM pg_sleep(1.25);
  END IF;
  RETURN NEW;
END
\$\$;
CREATE TRIGGER e14_03_slow_reaper_updates BEFORE UPDATE ON public.afe_agent_missions
FOR EACH ROW EXECUTE FUNCTION public.e14_03_slow_reaper_update();"

psql -v ON_ERROR_STOP=1 -q -c "INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after) VALUES
('22222222-2222-2222-2222-222222222240','11111111-1111-1111-1111-111111111114','$agent_id','running','33333333-3333-3333-3333-333333333350',now()-interval '60 seconds',1,3,now()),
('22222222-2222-2222-2222-222222222241','11111111-1111-1111-1111-111111111114','$agent_id','running','33333333-3333-3333-3333-333333333351',now()-interval '60 seconds',2,3,now()),
('22222222-2222-2222-2222-222222222242','11111111-1111-1111-1111-111111111114','$agent_id','running','33333333-3333-3333-3333-333333333352',now()-interval '60 seconds',3,3,now()),
('22222222-2222-2222-2222-222222222243','11111111-1111-1111-1111-111111111114','$agent_id','running','33333333-3333-3333-3333-333333333353',now()-interval '60 seconds',1,2,now()),
('22222222-2222-2222-2222-222222222244','11111111-1111-1111-1111-111111111114','$agent_id','running','33333333-3333-3333-3333-333333333354',now()-interval '60 seconds',1,2,now());"

reaper_sql="SELECT public.reap_expired_afe_agent_mission_leases('$workspace_id'::uuid,2);"
psql -v ON_ERROR_STOP=1 -qAt -c "$reaper_sql" >"$tmp_a" &
pid_a=$!
sleep 0.2
psql -v ON_ERROR_STOP=1 -qAt -c "$reaper_sql" >"$tmp_b" &
pid_b=$!
wait "$pid_a"
wait "$pid_b"

result_a="$(tr -d '[:space:]' <"$tmp_a")"
result_b="$(tr -d '[:space:]' <"$tmp_b")"
if [[ "$result_a" != "2" || "$result_b" != "2" ]]; then
  echo "Concurrent reapers must each respect batch_size=2 and claim disjoint unlocked rows; got A=$result_a B=$result_b"
  exit 1
fi

partial="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT (count(*) FILTER (WHERE status<>'running'))::text || ':' || (count(*) FILTER (WHERE status='running'))::text || ':' || (SELECT count(*) FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111114') FROM public.afe_agent_missions WHERE workspace_id='11111111-1111-1111-1111-111111111114';")"
if [[ "$partial" != "4:1:4" ]]; then
  echo "Expected first concurrent wave to reap four of five rows and log four events; got $partial"
  exit 1
fi

final_reaped="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.reap_expired_afe_agent_mission_leases('$workspace_id'::uuid,2);")"
if [[ "$(tr -d '[:space:]' <<<"$final_reaped")" != "1" ]]; then
  echo "Expected final partial batch to reap exactly one remaining row; got $final_reaped"
  exit 1
fi

assertions="$(psql -v ON_ERROR_STOP=1 -qAt -c "SELECT
  (count(*)=5 AND count(*) FILTER (WHERE status='queued')=4 AND count(*) FILTER (WHERE status='failed')=1 AND bool_and(lease_token IS NULL AND lease_expires_at IS NULL))::text || ':' ||
  (count(*) FILTER (WHERE status='queued' AND run_after>now())=4 AND count(*) FILTER (WHERE status='failed' AND run_after<=now())=1)::text || ':' ||
  (SELECT count(*)=5 FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111114')::text || ':' ||
  (SELECT bool_and(event_count=1) FROM (SELECT mission_id,count(*) event_count FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111114' GROUP BY mission_id) e)::text || ':' ||
  (SELECT count(*) FILTER (WHERE event_type='mission.lease_expired_retry_scheduled')=4 AND count(*) FILTER (WHERE event_type='mission.lease_expired_failed')=1 FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111114')::text
  FROM public.afe_agent_missions WHERE workspace_id='11111111-1111-1111-1111-111111111114';")"
if [[ "$assertions" != "true:true:true:true:true" ]]; then
  echo "Final reaper state/event integrity assertions failed: $assertions"
  psql -v ON_ERROR_STOP=1 -c "SELECT id,status,attempt_count,max_attempts,run_after,lease_token FROM public.afe_agent_missions WHERE workspace_id='11111111-1111-1111-1111-111111111114' ORDER BY id; SELECT mission_id,event_type,payload FROM public.afe_agent_events WHERE workspace_id='11111111-1111-1111-1111-111111111114' ORDER BY mission_id;"
  exit 1
fi

echo "PASS: two concurrent lease reapers processed disjoint rows (2+2), respected batch limits, and the final partial batch reaped one (total 5)."
echo "PASS: four queued retries have future schedules; one terminal failure has no future schedule; leases cleared and exactly one audit event per mission."
