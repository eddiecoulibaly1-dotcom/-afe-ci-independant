-- COO E14.00: atomically transition retry/terminal mission state and write its final audit event.
-- Prepared for isolated-test deployment only; do not apply until Preview DB isolation is verified.
CREATE OR REPLACE FUNCTION public.record_afe_agent_mission_retry_transition_atomic(
  p_workspace_id uuid,
  p_mission_id uuid,
  p_lease_token uuid,
  p_attempt integer,
  p_next_status text,
  p_failure_code text,
  p_failure_message text,
  p_run_after timestamptz,
  p_event_type text,
  p_event_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  m public.afe_agent_missions%ROWTYPE;
  v_transition_id text;
  v_existing_event_type text;
  v_existing_payload jsonb;
BEGIN
  IF p_next_status IS NULL OR p_next_status NOT IN ('queued','failed') THEN RAISE EXCEPTION 'invalid retry transition status'; END IF;
  IF p_event_type IS NULL OR p_event_type NOT IN ('mission.retry_scheduled','mission.failed','mission.deliberation_incomplete') THEN RAISE EXCEPTION 'invalid retry transition event type'; END IF;
  IF p_failure_code IS NULL OR length(p_failure_code)<1 THEN RAISE EXCEPTION 'failure code required'; END IF;
  IF p_run_after IS NULL THEN RAISE EXCEPTION 'run_after is required'; END IF;
  IF p_event_payload IS NULL OR jsonb_typeof(p_event_payload)<>'object' THEN RAISE EXCEPTION 'retry transition payload must be an object'; END IF;
  v_transition_id:=p_event_payload->>'transitionId';
  IF v_transition_id IS NULL OR length(v_transition_id)<8 THEN RAISE EXCEPTION 'transition id required'; END IF;
  IF p_event_payload->>'finalEventType' IS DISTINCT FROM p_event_type THEN RAISE EXCEPTION 'final event type payload mismatch'; END IF;
  IF p_event_payload->>'attempt' IS DISTINCT FROM p_attempt::text OR p_event_payload->>'failureCode' IS DISTINCT FROM p_failure_code OR p_event_payload->>'plannedStatus' IS DISTINCT FROM p_next_status THEN
    RAISE EXCEPTION 'retry transition payload mismatch';
  END IF;
  IF (p_event_payload->>'plannedRunAfter')::timestamptz IS DISTINCT FROM p_run_after THEN RAISE EXCEPTION 'retry schedule payload mismatch'; END IF;
  IF COALESCE((p_event_payload->>'maxAttempts')::integer,0)<1 THEN RAISE EXCEPTION 'invalid max attempts'; END IF;
  IF p_attempt<1 THEN RAISE EXCEPTION 'invalid attempt'; END IF;
  IF p_next_status='queued' THEN
    IF p_event_type NOT IN ('mission.retry_scheduled','mission.deliberation_incomplete') OR p_run_after<=now() OR p_event_payload->>'retryable' IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'invalid queued retry transition';
    END IF;
  ELSE
    -- Terminal failure is valid when the failure is permanent OR the retry ceiling
    -- has been reached. Reject only retryable failures that still have attempts left.
    IF p_event_type<>'mission.failed' OR p_run_after>now()
      OR p_event_payload->>'retryable' IS NULL
      OR p_event_payload->>'retryable' NOT IN ('true','false')
      OR (p_event_payload->>'retryable'='true' AND p_attempt<(p_event_payload->>'maxAttempts')::integer)
    THEN RAISE EXCEPTION 'invalid terminal failure transition'; END IF;
  END IF;

  SELECT * INTO m FROM public.afe_agent_missions
  WHERE id=p_mission_id AND workspace_id=p_workspace_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('committed',false,'reason','mission_not_found'); END IF;

  SELECT event_type,payload INTO v_existing_event_type,v_existing_payload FROM public.afe_agent_events
  WHERE workspace_id=p_workspace_id AND mission_id=p_mission_id
    AND payload->>'transitionId'=v_transition_id
    AND event_type IN ('mission.retry_scheduled','mission.failed','mission.deliberation_incomplete')
  ORDER BY created_at DESC LIMIT 1;
  IF v_existing_event_type IS NOT NULL THEN
    -- A replay is idempotent only for the same logical transition. An event with
    -- a colliding transition ID but altered core fields is not a success.
    IF v_existing_event_type<>p_event_type
      OR v_existing_payload->>'attempt' IS DISTINCT FROM p_event_payload->>'attempt'
      OR v_existing_payload->>'maxAttempts' IS DISTINCT FROM p_event_payload->>'maxAttempts'
      OR v_existing_payload->>'failureCode' IS DISTINCT FROM p_event_payload->>'failureCode'
      OR v_existing_payload->>'plannedStatus' IS DISTINCT FROM p_event_payload->>'plannedStatus'
      OR v_existing_payload->>'finalEventType' IS DISTINCT FROM p_event_payload->>'finalEventType'
      OR v_existing_payload->>'retryable' IS DISTINCT FROM p_event_payload->>'retryable'
    THEN RETURN jsonb_build_object('committed',false,'reason','transition_event_conflict'); END IF;
    RETURN jsonb_build_object('committed',true,'idempotent',true,'status',m.status,'transitionId',v_transition_id);
  END IF;

  IF m.status<>'running' OR m.lease_token IS DISTINCT FROM p_lease_token OR m.lease_expires_at IS NULL OR m.lease_expires_at<=now() OR m.attempt_count<>p_attempt THEN
    RETURN jsonb_build_object('committed',false,'reason','lease_or_attempt_mismatch','status',m.status);
  END IF;
  IF p_next_status='queued' AND p_attempt>=m.max_attempts THEN RAISE EXCEPTION 'retry attempts exhausted'; END IF;
  IF p_event_payload->>'maxAttempts' IS DISTINCT FROM m.max_attempts::text THEN RAISE EXCEPTION 'max attempts mismatch'; END IF;

  UPDATE public.afe_agent_missions SET
    status=p_next_status,failure_code=p_failure_code,failure_message=left(p_failure_message,4000),
    run_after=p_run_after,lease_token=NULL,lease_expires_at=NULL,updated_at=now()
  WHERE id=p_mission_id AND workspace_id=p_workspace_id;

  INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
  VALUES(p_workspace_id,p_mission_id,m.agent_id,'worker',p_event_type,p_event_payload);

  RETURN jsonb_build_object('committed',true,'idempotent',false,'status',p_next_status,'transitionId',v_transition_id);
END;
$$;
REVOKE ALL ON FUNCTION public.record_afe_agent_mission_retry_transition_atomic(uuid,uuid,uuid,integer,text,text,text,timestamptz,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_afe_agent_mission_retry_transition_atomic(uuid,uuid,uuid,integer,text,text,text,timestamptz,text,jsonb) TO service_role;

-- Terminal lease expiry must not leave a future retry timestamp. run_after is NOT NULL,
-- so use now() for terminal failures and a bounded future schedule only for queued retries.
CREATE OR REPLACE FUNCTION public.reap_expired_afe_agent_mission_leases(
  p_workspace_id uuid DEFAULT NULL,
  p_batch_size integer DEFAULT 50
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_count integer;
BEGIN
  IF p_batch_size<1 OR p_batch_size>100 THEN RAISE EXCEPTION 'invalid reaper batch size'; END IF;
  WITH expired AS (
    SELECT m.id FROM public.afe_agent_missions m
    WHERE m.status='running' AND m.lease_expires_at IS NOT NULL AND m.lease_expires_at<now()
      AND (p_workspace_id IS NULL OR m.workspace_id=p_workspace_id)
    ORDER BY m.lease_expires_at
    FOR UPDATE SKIP LOCKED
    LIMIT p_batch_size
  ), reaped AS (
    UPDATE public.afe_agent_missions m
    SET status=CASE WHEN m.attempt_count>=m.max_attempts THEN 'failed' ELSE 'queued' END,
      failure_code='WORKER_LEASE_EXPIRED',
      failure_message='Worker lease expired before a final mission state was recorded.',
      run_after=CASE WHEN m.attempt_count>=m.max_attempts THEN now()
        ELSE now()+make_interval(secs=>LEAST(900,15*POWER(2,GREATEST(0,m.attempt_count-1))::integer)) END,
      lease_token=NULL,lease_expires_at=NULL,updated_at=now()
    FROM expired e WHERE m.id=e.id
    RETURNING m.id,m.workspace_id,m.agent_id,m.attempt_count,m.max_attempts,m.status,m.run_after
  ), logged AS (
    INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
    SELECT workspace_id,id,agent_id,'worker',
      CASE WHEN status='failed' THEN 'mission.lease_expired_failed' ELSE 'mission.lease_expired_retry_scheduled' END,
      jsonb_build_object('attempt',attempt_count,'maxAttempts',max_attempts,'recoveredStatus',status,'runAfter',run_after)
    FROM reaped
    RETURNING id
  )
  SELECT count(*) INTO v_count FROM reaped;
  RETURN COALESCE(v_count,0);
END;
$$;
REVOKE ALL ON FUNCTION public.reap_expired_afe_agent_mission_leases(uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reap_expired_afe_agent_mission_leases(uuid,integer) TO service_role;
