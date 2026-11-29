-- E13.16: validate publication mode, audit correlation, and physical COO task coverage.
-- Replaces the E13.15 RPC body only; grants are preserved by CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION public.publish_coo_mission_results_atomic(
 p_workspace_id uuid,
 p_mission_id uuid,
 p_lease_token uuid,
 p_publication_id uuid,
 p_submission_mode text,
 p_mission_result jsonb,
 p_task_results jsonb,
 p_review_event_payload jsonb,
 p_deliverables_event_payload jsonb,
 p_blocked_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
 m public.afe_agent_missions%ROWTYPE;
 expected jsonb;
 task_sync jsonb;
 v_complete boolean;
 v_blocked integer:=0;
 v_incomplete integer:=0;
 v_reason text;
 v_progress integer;
 v_sum_progress integer:=0;
 v_task_count integer;
 v_deliverable_count integer;
 v_expected_count integer;
 v_mission_task_count integer;
 v_matching_task_count integer;
 v_updated_count integer;
 r jsonb;
 v_task_id uuid;
 v_status text;
 v_progress_numeric numeric;
 v_progress_int integer;
 v_final_result jsonb;
BEGIN
 IF p_submission_mode IS NULL OR p_submission_mode NOT IN ('awaiting_validation','partial') THEN
  RAISE EXCEPTION 'Invalid result submission mode';
 END IF;
 IF p_publication_id IS NULL OR jsonb_typeof(p_mission_result) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_task_results) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_review_event_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_deliverables_event_payload) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Result publication payload is incomplete';
 END IF;
 IF p_mission_result->>'publication_id' IS DISTINCT FROM p_publication_id::text
    OR p_review_event_payload->>'publicationId' IS DISTINCT FROM p_publication_id::text
    OR p_deliverables_event_payload->>'publicationId' IS DISTINCT FROM p_publication_id::text THEN
  RAISE EXCEPTION 'Publication id mismatch';
 END IF;

 SELECT * INTO m FROM public.afe_agent_missions
 WHERE id=p_mission_id AND workspace_id=p_workspace_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Mission not found'; END IF;

 -- A lost response may replay only the same publication and mode/result contract.
 IF m.status='paused' AND m.result=p_mission_result
    AND m.result->>'publication_id'=p_publication_id::text THEN
  IF p_submission_mode='awaiting_validation'
     AND m.result->'coo_review'->>'status'='pending'
     AND m.result->'coo_review'->>'closureEligible'='false'
     AND m.result->>'execution_state' IS DISTINCT FROM 'partial' THEN
   RETURN jsonb_build_object('complete',true,'blockedCount',0,'reason',COALESCE(m.blocked_reason,''),'publicationId',p_publication_id,'idempotent',true);
  ELSIF p_submission_mode='partial'
     AND m.result->>'execution_state'='partial' THEN
   RETURN jsonb_build_object('complete',false,'blockedCount',COALESCE((m.result->>'blocked_task_count')::integer,0),'reason',COALESCE(m.blocked_reason,''),'publicationId',p_publication_id,'idempotent',true);
  ELSE
   RAISE EXCEPTION 'Idempotent publication mode does not match committed result';
  END IF;
 END IF;

 IF m.status<>'running' OR m.lease_token IS DISTINCT FROM p_lease_token
    OR m.lease_expires_at IS NULL OR m.lease_expires_at<=now() THEN
  RAISE EXCEPTION 'Lease lost';
 END IF;

 expected:=COALESCE(m.input_context->'cooTasks','[]'::jsonb);
 IF jsonb_typeof(expected) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Mission COO task context must be an array';
 END IF;
 v_expected_count:=jsonb_array_length(expected);

 IF EXISTS(SELECT 1 FROM jsonb_array_elements(expected) e(value)
   WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'object' OR NULLIF(e.value->>'id','') IS NULL) THEN
  RAISE EXCEPTION 'Mission COO task context contains invalid task ids';
 END IF;
 IF (SELECT count(DISTINCT e.value->>'id') FROM jsonb_array_elements(expected) e(value))<>v_expected_count THEN
  RAISE EXCEPTION 'Mission COO task context contains duplicate task ids';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_task_results) x(value)
   WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'object'
      OR NULLIF(x.value->>'taskId','') IS NULL
      OR jsonb_typeof(x.value->'progressPercent') IS DISTINCT FROM 'number') THEN
  RAISE EXCEPTION 'Task result payload contains invalid fields';
 END IF;
 IF jsonb_array_length(p_task_results)<>v_expected_count
    OR (SELECT count(DISTINCT x.value->>'taskId') FROM jsonb_array_elements(p_task_results) x(value))<>v_expected_count
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(expected) e(value)
      WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_task_results) x(value) WHERE x.value->>'taskId'=e.value->>'id'))
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_task_results) x(value)
      WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(expected) e(value) WHERE e.value->>'id'=x.value->>'taskId')) THEN
  RAISE EXCEPTION 'Task results coverage mismatch';
 END IF;

 -- Fail closed if the mission's persisted operational task rows diverge from its
 -- declared task context (including undeclared extra tasks).
 SELECT count(*) INTO v_mission_task_count FROM public.afe_operational_tasks
 WHERE workspace_id=p_workspace_id AND mission_id=p_mission_id;
 SELECT count(*) INTO v_matching_task_count FROM public.afe_operational_tasks t
 WHERE t.workspace_id=p_workspace_id AND t.mission_id=p_mission_id
   AND t.id IN (SELECT (x.value->>'taskId')::uuid FROM jsonb_array_elements(p_task_results) x(value));
 IF v_mission_task_count<>v_expected_count OR v_matching_task_count<>v_expected_count THEN
  RAISE EXCEPTION 'Persisted COO task rows do not match mission task context';
 END IF;

 FOR r IN SELECT value FROM jsonb_array_elements(p_task_results) LOOP
  v_task_id:=(r->>'taskId')::uuid;
  v_status:=r->>'status';
  v_progress_numeric:=(r->>'progressPercent')::numeric;
  IF v_progress_numeric<>trunc(v_progress_numeric) OR v_progress_numeric<0 OR v_progress_numeric>100 THEN
   RAISE EXCEPTION 'Invalid task progress';
  END IF;
  v_progress_int:=v_progress_numeric::integer;
  IF v_status IS NULL OR v_status NOT IN('done','in_progress','blocked') THEN
   RAISE EXCEPTION 'Invalid task status';
  END IF;
  IF v_status='done' AND (v_progress_int<>100 OR length(btrim(COALESCE(r->>'deliverable','')))<20) THEN
   RAISE EXCEPTION 'Completed task requires full progress and deliverable';
  END IF;
  IF v_status='blocked' AND length(btrim(COALESCE(r->>'blockedReason','')))=0 THEN
   RAISE EXCEPTION 'Blocked task requires reason';
  END IF;
  v_sum_progress:=v_sum_progress+v_progress_int;
  IF v_status<>'done' THEN
   v_incomplete:=v_incomplete+1;
   IF v_status='blocked' THEN v_blocked:=v_blocked+1; END IF;
  END IF;
 END LOOP;

 IF p_submission_mode='awaiting_validation' THEN
  IF v_incomplete<>0 OR p_mission_result->'coo_review'->>'status' IS DISTINCT FROM 'pending'
     OR p_mission_result->'coo_review'->>'closureEligible' IS DISTINCT FROM 'false'
     OR p_mission_result->>'execution_state' IS DISTINCT FROM NULL
     AND p_mission_result->>'execution_state'='partial' THEN
   RAISE EXCEPTION 'Complete publication must remain pending COO validation';
  END IF;
 ELSE
  IF v_expected_count=0 OR v_incomplete=0 OR p_mission_result->>'execution_state' IS DISTINCT FROM 'partial' THEN
   RAISE EXCEPTION 'Partial publication requires incomplete tasks';
  END IF;
  v_progress:=round(v_sum_progress::numeric/v_expected_count)::integer;
  v_final_result:=p_mission_result||jsonb_build_object('execution_state','partial','blocked_task_count',v_blocked,'mission_progress_percent',v_progress);
 END IF;
 IF p_submission_mode='awaiting_validation' THEN
  v_final_result:=p_mission_result;
  v_progress:=100;
 END IF;

 IF v_expected_count>0 THEN
  UPDATE public.afe_operational_tasks t SET
   completion_evidence=CASE WHEN x.value->>'status'='done' THEN
    jsonb_build_object('source','coo_agent_result','workspaceId',p_workspace_id,'missionId',p_mission_id,
      'taskId',t.id,'publicationId',p_publication_id,'summary',x.value->>'summary',
      'deliverable',x.value->>'deliverable','submittedAt',now())
    ELSE t.completion_evidence END,
   completion_exception_reason=CASE WHEN x.value->>'status'='done' THEN NULL ELSE t.completion_exception_reason END,
   updated_at=now()
  FROM jsonb_array_elements(p_task_results) x(value)
  WHERE t.id=(x.value->>'taskId')::uuid AND t.workspace_id=p_workspace_id AND t.mission_id=p_mission_id;
  GET DIAGNOSTICS v_updated_count=ROW_COUNT;
  IF v_updated_count<>v_expected_count THEN RAISE EXCEPTION 'Task outside mission or missing'; END IF;
 END IF;

 task_sync:=public.apply_coo_task_results_atomic(p_workspace_id,p_mission_id,p_lease_token,v_final_result,p_task_results);
 v_complete:=COALESCE((task_sync->>'complete')::boolean,false);
 v_reason:=COALESCE(task_sync->>'reason','');
 v_task_count:=jsonb_array_length(p_task_results);
 v_deliverable_count:=CASE WHEN jsonb_typeof(v_final_result->'deliverables')='array' THEN jsonb_array_length(v_final_result->'deliverables') ELSE 0 END;
 IF p_submission_mode='awaiting_validation' AND NOT v_complete THEN RAISE EXCEPTION 'Incomplete tasks cannot be handed to COO validation'; END IF;
 IF p_submission_mode='partial' AND v_complete THEN RAISE EXCEPTION 'Partial publication has no incomplete task'; END IF;

 IF v_complete THEN
  UPDATE public.afe_agent_missions SET status='paused',result=v_final_result,progress_percent=100,
   blocked_reason=left(COALESCE(p_blocked_reason,'Livrables soumis — validation indépendante et décision COO requises avant clôture.'),3000),
   lease_token=NULL,lease_expires_at=NULL,updated_at=now()
  WHERE id=p_mission_id AND workspace_id=p_workspace_id;
  INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
  VALUES(p_workspace_id,p_mission_id,m.agent_id,'worker','mission.awaiting_coo_validation',
   jsonb_build_object('reviewStatus','pending','closureEligible',false,'publicationId',p_publication_id,'deliverableCount',v_deliverable_count,'taskCount',v_task_count,'atomic',true));
 ELSE
  IF v_reason='' THEN v_reason:=COALESCE(p_blocked_reason,'Exécution partielle — tâches restantes à terminer.'); END IF;
  UPDATE public.afe_agent_missions SET status='paused',result=v_final_result,progress_percent=v_progress,
   blocked_reason=left(v_reason,3000),lease_token=NULL,lease_expires_at=NULL,updated_at=now()
  WHERE id=p_mission_id AND workspace_id=p_workspace_id;
 END IF;

 INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
 VALUES(p_workspace_id,p_mission_id,m.agent_id,'worker','mission.deliverables.submitted',p_deliverables_event_payload);
 INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
 VALUES(p_workspace_id,p_mission_id,m.agent_id,'worker','mission.evidence.reviewed',p_review_event_payload);
 RETURN jsonb_build_object('complete',v_complete,'blockedCount',v_blocked,'reason',v_reason,'publicationId',p_publication_id,'idempotent',false);
END;$$;
