-- Real PostgreSQL assertions for the E14.00 migration. Entire fixture rolls back.
BEGIN;

CREATE FUNCTION pg_temp.assert_true(p_condition boolean, p_message text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS DISTINCT FROM true THEN RAISE EXCEPTION 'assertion failed: %', p_message; END IF;
END $$;

DO $$
DECLARE
  rpc text := 'public.record_afe_agent_mission_retry_transition_atomic(uuid, uuid, uuid, integer, text, text, text, timestamp with time zone, text, jsonb)';
  rpc_oid regprocedure := rpc::regprocedure;
  cfg text[];
BEGIN
  PERFORM pg_temp.assert_true(has_function_privilege('service_role', rpc, 'EXECUTE'), 'service_role can execute atomic RPC');
  PERFORM pg_temp.assert_true(NOT has_function_privilege('anon', rpc, 'EXECUTE'), 'anon cannot execute atomic RPC');
  PERFORM pg_temp.assert_true(NOT has_function_privilege('authenticated', rpc, 'EXECUTE'), 'authenticated cannot execute atomic RPC');
  SELECT proconfig INTO cfg FROM pg_proc WHERE oid=rpc_oid;
  PERFORM pg_temp.assert_true(cfg @> ARRAY['search_path=public, pg_temp'], 'atomic RPC pins search_path');
  PERFORM pg_temp.assert_true(
    NOT EXISTS (SELECT 1 FROM aclexplode((SELECT proacl FROM pg_proc WHERE oid=rpc_oid)) WHERE grantee=0 AND privilege_type='EXECUTE'),
    'PUBLIC cannot execute atomic RPC'
  );
  PERFORM pg_temp.assert_true(
    (SELECT prosecdef FROM pg_proc WHERE oid=rpc_oid),
    'atomic RPC is SECURITY DEFINER'
  );
END $$;

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111111';
  agent uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  mission uuid := '22222222-2222-2222-2222-222222222222';
  lease uuid := '33333333-3333-3333-3333-333333333333';
  schedule timestamptz := now()+interval '30 seconds';
  payload jsonb;
  result jsonb;
  row_state public.afe_agent_missions%ROWTYPE;
  event_count integer;
BEGIN
  INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after)
  VALUES(mission,w,agent,'running',lease,now()+interval '2 minutes',1,3,now());

  payload:=jsonb_build_object('transitionId','e14-retry-transition-0001','attempt',1,'maxAttempts',3,
    'failureCode','TRANSIENT_TEST','retryable',true,'plannedStatus','queued','plannedRunAfter',schedule,
    'finalEventType','mission.retry_scheduled');

  result:=public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','TRANSIENT_TEST','temporary test error',schedule,'mission.retry_scheduled',payload);
  PERFORM pg_temp.assert_true(result->>'committed'='true' AND result->>'idempotent'='false','valid retry transition commits once');
  SELECT * INTO row_state FROM public.afe_agent_missions WHERE id=mission;
  PERFORM pg_temp.assert_true(row_state.status='queued' AND row_state.lease_token IS NULL AND row_state.lease_expires_at IS NULL,'retry clears lease and queues mission');
  PERFORM pg_temp.assert_true(row_state.run_after=schedule AND row_state.failure_code='TRANSIENT_TEST','retry schedule and failure code persisted');
  SELECT count(*) INTO event_count FROM public.afe_agent_events WHERE mission_id=mission AND event_type='mission.retry_scheduled';
  PERFORM pg_temp.assert_true(event_count=1,'one final retry event inserted');

  result:=public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','TRANSIENT_TEST','temporary test error',schedule,'mission.retry_scheduled',payload);
  PERFORM pg_temp.assert_true(result->>'committed'='true' AND result->>'idempotent'='true','same transition replay is idempotent');
  SELECT count(*) INTO event_count FROM public.afe_agent_events WHERE mission_id=mission AND event_type='mission.retry_scheduled';
  PERFORM pg_temp.assert_true(event_count=1,'replay does not duplicate final event');

  result:=public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','OTHER_FAILURE','changed error',schedule,'mission.retry_scheduled',
    payload||jsonb_build_object('failureCode','OTHER_FAILURE'));
  PERFORM pg_temp.assert_true(result->>'committed'='false' AND result->>'reason'='transition_event_conflict','replay with changed core identity is rejected');
END $$;

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111111';
  agent uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  mission uuid := '22222222-2222-2222-2222-222222222223';
  lease uuid := '33333333-3333-3333-3333-333333333334';
  schedule timestamptz := now()-interval '1 second';
  payload jsonb;
  result jsonb;
  row_state public.afe_agent_missions%ROWTYPE;
BEGIN
  INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after)
  VALUES(mission,w,agent,'running',lease,now()+interval '2 minutes',1,5,now());
  payload:=jsonb_build_object('transitionId','e14-terminal-permanent-0001','attempt',1,'maxAttempts',5,
    'failureCode','PERMANENT_TEST','retryable',false,'plannedStatus','failed','plannedRunAfter',schedule,
    'finalEventType','mission.failed');
  result:=public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'failed','PERMANENT_TEST','permanent test error',schedule,'mission.failed',payload);
  PERFORM pg_temp.assert_true(result->>'committed'='true','permanent failure below ceiling may terminate');
  SELECT * INTO row_state FROM public.afe_agent_missions WHERE id=mission;
  PERFORM pg_temp.assert_true(row_state.status='failed' AND row_state.run_after<=now() AND row_state.lease_token IS NULL,'terminal failure has no future schedule and clears lease');
END $$;

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111111';
  agent uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  mission uuid := '22222222-2222-2222-2222-222222222224';
  lease uuid := '33333333-3333-3333-3333-333333333335';
  schedule timestamptz := now()-interval '1 second';
  payload jsonb;
  result jsonb;
BEGIN
  INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after)
  VALUES(mission,w,agent,'running',lease,now()+interval '2 minutes',5,5,now());
  payload:=jsonb_build_object('transitionId','e14-terminal-ceiling-0001','attempt',5,'maxAttempts',5,
    'failureCode','TRANSIENT_TEST','retryable',true,'plannedStatus','failed','plannedRunAfter',schedule,
    'finalEventType','mission.failed');
  result:=public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,5,'failed','TRANSIENT_TEST','retry ceiling reached',schedule,'mission.failed',payload);
  PERFORM pg_temp.assert_true(result->>'committed'='true','retryable failure at ceiling may terminate');
END $$;

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111111';
  agent uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  mission uuid := '22222222-2222-2222-2222-222222222231';
  lease uuid := '33333333-3333-3333-3333-333333333343';
  schedule timestamptz := now()+interval '30 seconds';
  payload jsonb;
  error_seen boolean := false;
  row_state public.afe_agent_missions%ROWTYPE;
BEGIN
  INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after)
  VALUES(mission,w,agent,'running',lease,now()+interval '2 minutes',5,5,now());
  payload:=jsonb_build_object('transitionId','e14-queued-ceiling-0001','attempt',5,'maxAttempts',5,
    'failureCode','TRANSIENT_TEST','retryable',true,'plannedStatus','queued','plannedRunAfter',schedule,
    'finalEventType','mission.retry_scheduled');
  BEGIN
    PERFORM public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,5,'queued','TRANSIENT_TEST','retry ceiling queued test',schedule,'mission.retry_scheduled',payload);
    RAISE EXCEPTION 'expected queued retry ceiling rejection';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'retry attempts exhausted' THEN RAISE; END IF;
    error_seen:=true;
  END;
  PERFORM pg_temp.assert_true(error_seen,'queued retry at max attempts is rejected');
  SELECT * INTO row_state FROM public.afe_agent_missions WHERE id=mission;
  PERFORM pg_temp.assert_true(row_state.status='running' AND row_state.lease_token=lease,'queued retry at ceiling leaves mission unchanged');
  PERFORM pg_temp.assert_true(NOT EXISTS(SELECT 1 FROM public.afe_agent_events WHERE mission_id=mission),'queued retry at ceiling writes no final event');
END $$;

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111111';
  mission uuid := '22222222-2222-2222-2222-222222222232';
  lease uuid := '33333333-3333-3333-3333-333333333344';
  schedule timestamptz := now()+interval '30 seconds';
  payload jsonb;
BEGIN
  payload:=jsonb_build_object('transitionId','e14-payload-contract-0001','attempt',1,'maxAttempts',3,
    'failureCode','TEST','retryable',true,'plannedStatus','queued','plannedRunAfter',schedule,
    'finalEventType','mission.retry_scheduled');
  BEGIN
    PERFORM public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','TEST','schedule mismatch',schedule,'mission.retry_scheduled',
      payload||jsonb_build_object('plannedRunAfter',schedule+interval '1 second'));
    RAISE EXCEPTION 'expected schedule mismatch rejection';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'retry schedule payload mismatch' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','TEST','event type mismatch',schedule,'mission.retry_scheduled',
      payload||jsonb_build_object('finalEventType','mission.failed'));
    RAISE EXCEPTION 'expected final event type mismatch rejection';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'final event type payload mismatch' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','TEST','null payload',schedule,'mission.retry_scheduled',NULL);
    RAISE EXCEPTION 'expected null payload rejection';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'retry transition payload must be an object' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','TEST','invalid max attempts',schedule,'mission.retry_scheduled',
      payload||jsonb_build_object('maxAttempts',0));
    RAISE EXCEPTION 'expected invalid max attempts rejection';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'invalid max attempts' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,0,'queued','TEST','invalid attempt',schedule,'mission.retry_scheduled',
      payload||jsonb_build_object('attempt',0));
    RAISE EXCEPTION 'expected invalid attempt rejection';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'invalid attempt' THEN RAISE; END IF;
  END;
END $$;

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111111';
  agent uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  mission uuid := '22222222-2222-2222-2222-222222222225';
  lease uuid := '33333333-3333-3333-3333-333333333336';
  schedule timestamptz := now()-interval '1 second';
  payload jsonb;
  row_state public.afe_agent_missions%ROWTYPE;
BEGIN
  INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after)
  VALUES(mission,w,agent,'running',lease,now()+interval '2 minutes',1,5,now());
  payload:=jsonb_build_object('transitionId','e14-terminal-invalid-0001','attempt',1,'maxAttempts',5,
    'failureCode','TRANSIENT_TEST','retryable',true,'plannedStatus','failed','plannedRunAfter',schedule,
    'finalEventType','mission.failed');
  BEGIN
    PERFORM public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'failed','TRANSIENT_TEST','not terminal yet',schedule,'mission.failed',payload);
    RAISE EXCEPTION 'expected terminal retry validation rejection';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'invalid terminal failure transition' THEN RAISE; END IF;
  END;
  SELECT * INTO row_state FROM public.afe_agent_missions WHERE id=mission;
  PERFORM pg_temp.assert_true(row_state.status='running' AND row_state.lease_token=lease,'invalid terminal retry leaves mission unchanged');
  PERFORM pg_temp.assert_true(NOT EXISTS(SELECT 1 FROM public.afe_agent_events WHERE mission_id=mission AND event_type='mission.failed'),'invalid terminal retry writes no final event');
END $$;

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111111';
  other_w uuid := '11111111-1111-1111-1111-111111111112';
  agent uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  mission uuid := '22222222-2222-2222-2222-222222222226';
  lease uuid := '33333333-3333-3333-3333-333333333337';
  schedule timestamptz := now()+interval '30 seconds';
  payload jsonb;
  result jsonb;
BEGIN
  INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after)
  VALUES(mission,w,agent,'running',lease,now()+interval '2 minutes',1,3,now());
  payload:=jsonb_build_object('transitionId','e14-fence-wrong-lease-0001','attempt',1,'maxAttempts',3,
    'failureCode','TEST','retryable',true,'plannedStatus','queued','plannedRunAfter',schedule,'finalEventType','mission.retry_scheduled');
  result:=public.record_afe_agent_mission_retry_transition_atomic(w,mission,'33333333-3333-3333-3333-333333333338',1,'queued','TEST','wrong lease',schedule,'mission.retry_scheduled',payload);
  PERFORM pg_temp.assert_true(result->>'committed'='false' AND result->>'reason'='lease_or_attempt_mismatch','wrong lease is fenced');
  result:=public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,2,'queued','TEST','wrong attempt',schedule,'mission.retry_scheduled',payload||jsonb_build_object('attempt',2));
  PERFORM pg_temp.assert_true(result->>'committed'='false' AND result->>'reason'='lease_or_attempt_mismatch','wrong attempt is fenced');
  result:=public.record_afe_agent_mission_retry_transition_atomic(other_w,mission,lease,1,'queued','TEST','wrong workspace',schedule,'mission.retry_scheduled',payload);
  PERFORM pg_temp.assert_true(result->>'committed'='false' AND result->>'reason'='mission_not_found','workspace mismatch does not cross boundaries');
  UPDATE public.afe_agent_missions SET lease_expires_at=now()-interval '1 second' WHERE id=mission;
  result:=public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','TEST','expired lease',schedule,'mission.retry_scheduled',payload);
  PERFORM pg_temp.assert_true(result->>'committed'='false' AND result->>'reason'='lease_or_attempt_mismatch','expired lease is fenced');
  PERFORM pg_temp.assert_true(NOT EXISTS(SELECT 1 FROM public.afe_agent_events WHERE mission_id=mission),'fenced transitions write no final event');
END $$;

CREATE FUNCTION public.e14_test_reject_retry_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.mission_id='22222222-2222-2222-2222-222222222227' AND NEW.event_type='mission.retry_scheduled' THEN
    RAISE EXCEPTION 'injected audit insert failure for rollback test';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER e14_test_reject_retry_event BEFORE INSERT ON public.afe_agent_events
FOR EACH ROW EXECUTE FUNCTION public.e14_test_reject_retry_event();

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111111';
  agent uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  mission uuid := '22222222-2222-2222-2222-222222222227';
  lease uuid := '33333333-3333-3333-3333-333333333339';
  schedule timestamptz := now()+interval '30 seconds';
  payload jsonb;
  row_state public.afe_agent_missions%ROWTYPE;
  error_seen boolean := false;
BEGIN
  INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after)
  VALUES(mission,w,agent,'running',lease,now()+interval '2 minutes',1,3,now());
  payload:=jsonb_build_object('transitionId','e14-rollback-event-0001','attempt',1,'maxAttempts',3,
    'failureCode','TEST','retryable',true,'plannedStatus','queued','plannedRunAfter',schedule,'finalEventType','mission.retry_scheduled');
  BEGIN
    PERFORM public.record_afe_agent_mission_retry_transition_atomic(w,mission,lease,1,'queued','TEST','trigger rollback',schedule,'mission.retry_scheduled',payload);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='injected audit insert failure for rollback test' THEN error_seen:=true; ELSE RAISE; END IF;
  END;
  PERFORM pg_temp.assert_true(error_seen,'audit insertion failure was injected');
  SELECT * INTO row_state FROM public.afe_agent_missions WHERE id=mission;
  PERFORM pg_temp.assert_true(row_state.status='running' AND row_state.lease_token=lease,'mission update rolled back when audit insert failed');
  PERFORM pg_temp.assert_true(NOT EXISTS(SELECT 1 FROM public.afe_agent_events WHERE mission_id=mission),'failed audit insert leaves no final event');
END $$;

DO $$
DECLARE
  w uuid := '11111111-1111-1111-1111-111111111113';
  agent uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  retry_mission uuid := '22222222-2222-2222-2222-222222222228';
  terminal_mission uuid := '22222222-2222-2222-2222-222222222229';
  reaped integer;
  expired_before integer;
  retry_state public.afe_agent_missions%ROWTYPE;
  terminal_state public.afe_agent_missions%ROWTYPE;
  retry_event_count integer;
  terminal_event_count integer;
BEGIN
  INSERT INTO public.afe_agent_missions(id,workspace_id,agent_id,status,lease_token,lease_expires_at,attempt_count,max_attempts,run_after)
  VALUES
    (retry_mission,w,agent,'running','33333333-3333-3333-3333-333333333340',now()-interval '1 minute',1,3,now()),
    (terminal_mission,w,agent,'running','33333333-3333-3333-3333-333333333341',now()-interval '1 minute',3,3,now());
  SELECT count(*) INTO expired_before FROM public.afe_agent_missions m WHERE m.workspace_id=w AND m.status='running' AND m.lease_expires_at<now();
  PERFORM pg_temp.assert_true(expired_before=2,'reaper test workspace contains exactly two expired running missions');
  reaped:=public.reap_expired_afe_agent_mission_leases(w,50);
  PERFORM pg_temp.assert_true(reaped=2,'lease reaper processed both expired rows in the isolated workspace');
  SELECT * INTO retry_state FROM public.afe_agent_missions WHERE id=retry_mission;
  SELECT * INTO terminal_state FROM public.afe_agent_missions WHERE id=terminal_mission;
  PERFORM pg_temp.assert_true(retry_state.status='queued' AND retry_state.run_after>now() AND retry_state.run_after<=now()+interval '15 minutes','expired lease below ceiling is queued with bounded backoff');
  PERFORM pg_temp.assert_true(terminal_state.status='failed' AND terminal_state.run_after<=now(),'expired lease at ceiling is terminal with no future schedule');
  SELECT count(*) INTO retry_event_count FROM public.afe_agent_events WHERE mission_id=retry_mission AND event_type='mission.lease_expired_retry_scheduled';
  SELECT count(*) INTO terminal_event_count FROM public.afe_agent_events WHERE mission_id=terminal_mission AND event_type='mission.lease_expired_failed';
  PERFORM pg_temp.assert_true(retry_event_count=1 AND terminal_event_count=1,'lease reaper records one atomic event per transition');
  reaped:=public.reap_expired_afe_agent_mission_leases(w,50);
  PERFORM pg_temp.assert_true(reaped=0,'lease reaper replay does not reprocess terminal/queued rows');
END $$;

ROLLBACK;
