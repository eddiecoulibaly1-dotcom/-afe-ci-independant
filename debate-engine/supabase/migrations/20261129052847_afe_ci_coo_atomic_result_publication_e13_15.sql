-- E13.15: publish task state, mission result, independent review and COO handoff
-- in one transaction. This additive RPC reuses the existing task-result RPC so
-- task constraints, evidence rules and incomplete-task recovery stay consistent.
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
 v_blocked integer;
 v_reason text;
 v_progress integer;
 v_task_count integer;
 v_deliverable_count integer;
BEGIN
 IF p_submission_mode IS NULL OR p_submission_mode NOT IN ('awaiting_validation','partial') THEN RAISE EXCEPTION 'Invalid result submission mode'; END IF;
 IF p_publication_id IS NULL OR p_mission_result IS NULL OR p_task_results IS NULL OR jsonb_typeof(p_task_results)<>'array' THEN RAISE EXCEPTION 'Result publication payload is incomplete'; END IF;
 IF p_review_event_payload IS NULL OR p_deliverables_event_payload IS NULL THEN RAISE EXCEPTION 'Result evidence payload is incomplete'; END IF;
 IF p_mission_result->>'publication_id' IS DISTINCT FROM p_publication_id::text THEN RAISE EXCEPTION 'Publication id mismatch'; END IF;

 SELECT * INTO m FROM public.afe_agent_missions WHERE id=p_mission_id AND workspace_id=p_workspace_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Mission not found'; END IF;
 -- A lost response may retry with the same publication id. Return only when the
 -- exact result payload was committed; a changed payload is never accepted.
 IF m.status='paused' AND m.result=p_mission_result AND m.result->>'publication_id'=p_publication_id::text THEN
  RETURN jsonb_build_object('complete',p_submission_mode='awaiting_validation','blockedCount',COALESCE((m.result->>'blocked_task_count')::integer,0),'reason',COALESCE(m.blocked_reason,''),'publicationId',p_publication_id,'idempotent',true);
 END IF;
 IF m.status<>'running' OR m.lease_token IS DISTINCT FROM p_lease_token OR m.lease_expires_at IS NULL OR m.lease_expires_at<=now() THEN
  RAISE EXCEPTION 'Lease lost';
 END IF;
 IF p_submission_mode='awaiting_validation' AND (p_mission_result->'coo_review'->>'status'<>'pending' OR p_mission_result->'coo_review'->>'closureEligible' IS DISTINCT FROM 'false') THEN
  RAISE EXCEPTION 'COO validation handoff must remain pending and non-closable';
 END IF;
 IF p_submission_mode='partial' AND p_mission_result->>'execution_state'<>'partial' THEN RAISE EXCEPTION 'Partial publication requires partial execution state'; END IF;

 -- Validate task-result coverage before pre-populating completion evidence.
 -- The existing task RPC is reused for status/progress updates, but E1 requires
 -- evidence to be present before a task may transition to done.
 expected:=COALESCE(m.input_context->'cooTasks','[]'::jsonb);
 IF jsonb_typeof(expected)<>'array' THEN RAISE EXCEPTION 'Mission COO task context must be an array'; END IF;
 IF jsonb_array_length(expected)<>jsonb_array_length(p_task_results) OR
    (SELECT count(DISTINCT x.value->>'taskId') FROM jsonb_array_elements(p_task_results) x(value))<>jsonb_array_length(expected) OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(expected) e WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_task_results) x WHERE x.value->>'taskId'=e.value->>'id')) OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(p_task_results) x WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(expected) e WHERE e.value->>'id'=x.value->>'taskId')) THEN
  RAISE EXCEPTION 'Task results coverage mismatch';
 END IF;
 IF jsonb_array_length(expected)>0 THEN
  UPDATE public.afe_operational_tasks t SET completion_evidence=CASE WHEN x.value->>'status'='done' THEN
   jsonb_build_object('source','coo_agent_result','workspaceId',p_workspace_id,'missionId',p_mission_id,'taskId',t.id,
    'publicationId',p_publication_id,'summary',x.value->>'summary','deliverable',x.value->>'deliverable','submittedAt',now()) ELSE NULL END,
   completion_exception_reason=NULL,updated_at=now()
  FROM jsonb_array_elements(p_task_results) x(value)
  WHERE t.id=(x.value->>'taskId')::uuid AND t.workspace_id=p_workspace_id AND t.mission_id=p_mission_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task outside mission or missing'; END IF;
 END IF;
 -- This call updates COO task status/progress and emits the incomplete-task
 -- event when needed. It is nested in this transaction, so all evidence, tasks,
 -- mission state and events share one rollback boundary.
 task_sync:=public.apply_coo_task_results_atomic(p_workspace_id,p_mission_id,p_lease_token,p_mission_result,p_task_results);
 v_complete:=COALESCE((task_sync->>'complete')::boolean,false);
 v_blocked:=COALESCE((task_sync->>'blockedCount')::integer,0);
 v_reason:=COALESCE(task_sync->>'reason','');
 v_task_count:=jsonb_array_length(p_task_results);
 v_deliverable_count:=CASE WHEN jsonb_typeof(p_mission_result->'deliverables')='array' THEN jsonb_array_length(p_mission_result->'deliverables') ELSE 0 END;
 IF p_submission_mode='awaiting_validation' AND NOT v_complete THEN RAISE EXCEPTION 'Incomplete tasks cannot be handed to COO validation'; END IF;
 IF p_submission_mode='partial' AND v_complete THEN RAISE EXCEPTION 'Partial publication has no incomplete task'; END IF;

 IF v_complete THEN
  UPDATE public.afe_agent_missions SET status='paused',result=p_mission_result,progress_percent=100,
   blocked_reason=left(COALESCE(p_blocked_reason,'Livrables soumis — validation indépendante et décision COO requises avant clôture.'),3000),
   lease_token=NULL,lease_expires_at=NULL,updated_at=now()
  WHERE id=p_mission_id AND workspace_id=p_workspace_id;
  INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
  VALUES(p_workspace_id,p_mission_id,m.agent_id,'worker','mission.awaiting_coo_validation',
   jsonb_build_object('reviewStatus','pending','closureEligible',false,'publicationId',p_publication_id,'deliverableCount',v_deliverable_count,'taskCount',v_task_count,'atomic',true));
 ELSE
  v_progress:=GREATEST(0,LEAST(100,COALESCE((p_mission_result->>'mission_progress_percent')::integer,0)));
  IF v_reason='' THEN v_reason:=COALESCE(p_blocked_reason,'Exécution partielle — tâches restantes à terminer.'); END IF;
  UPDATE public.afe_agent_missions SET status='paused',result=p_mission_result,progress_percent=v_progress,
   blocked_reason=left(v_reason,3000),lease_token=NULL,lease_expires_at=NULL,updated_at=now()
  WHERE id=p_mission_id AND workspace_id=p_workspace_id;
 END IF;

 INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
 VALUES(p_workspace_id,p_mission_id,m.agent_id,'worker','mission.deliverables.submitted',p_deliverables_event_payload);
 INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
 VALUES(p_workspace_id,p_mission_id,m.agent_id,'worker','mission.evidence.reviewed',p_review_event_payload);
 RETURN jsonb_build_object('complete',v_complete,'blockedCount',v_blocked,'reason',v_reason,'publicationId',p_publication_id,'idempotent',false);
END;$$;

REVOKE ALL ON FUNCTION public.publish_coo_mission_results_atomic(uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.publish_coo_mission_results_atomic(uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,text) TO service_role;
