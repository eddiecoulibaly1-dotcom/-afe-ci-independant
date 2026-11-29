-- E13.50: reject coercion/clamping for task priority and require strict timezone-qualified due_at.
-- Function-only change; prepared but not applied.
CREATE OR REPLACE FUNCTION public.dispatch_coo_workstream_atomic(
 p_workspace_id uuid,p_run_id uuid,p_department_id uuid,p_director_id uuid,p_created_by uuid,
 p_mission_title text,p_objective text,p_input_context jsonb,p_priority smallint,p_autonomy_level smallint,
 p_due_at timestamptz,p_mission_key text,p_tasks jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.afe_agent_missions%ROWTYPE; d public.afe_org_departments%ROWTYPE; a public.afe_agents%ROWTYPE; r public.afe_coo_runs%ROWTYPE;
 task jsonb;old_task jsonb;tid uuid;tkey text;tasks jsonb:='[]'::jsonb;n integer:=0;old_tasks jsonb;idx integer:=0;expected_priority smallint;expected_due_at timestamptz;priority_text text;due_text text;seen_task_keys text[]:=ARRAY[]::text[];
BEGIN
 IF p_tasks IS NULL THEN RAISE EXCEPTION 'Tasks array must contain 1..8 entries';END IF;
 IF jsonb_typeof(p_tasks)<>'array' THEN RAISE EXCEPTION 'Tasks array must contain 1..8 entries';END IF;
 IF jsonb_array_length(p_tasks)<1 OR jsonb_array_length(p_tasks)>8 THEN RAISE EXCEPTION 'Tasks array must contain 1..8 entries';END IF;
 SELECT * INTO r FROM public.afe_coo_runs WHERE id=p_run_id AND workspace_id=p_workspace_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COO run not found';END IF;
 SELECT * INTO d FROM public.afe_org_departments WHERE id=p_department_id AND workspace_id=p_workspace_id AND active AND NOT is_independent AND NOT human_only FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Department not eligible';END IF;
 SELECT * INTO a FROM public.afe_agents WHERE id=p_director_id AND workspace_id=p_workspace_id AND department_id=p_department_id AND status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Director not active in department';END IF;
 INSERT INTO public.afe_agent_missions(workspace_id,agent_id,department_id,created_by,title,objective,input_context,priority,autonomy_level,due_at,progress_percent,idempotency_key,orchestration_mode,orchestration_summary)
 VALUES(p_workspace_id,p_director_id,p_department_id,p_created_by,p_mission_title,p_objective,COALESCE(p_input_context,'{}'),p_priority,p_autonomy_level,p_due_at,0,p_mission_key,'leaf',jsonb_build_object('cooRunId',p_run_id))
 ON CONFLICT(workspace_id,idempotency_key) DO NOTHING;
 SELECT * INTO m FROM public.afe_agent_missions WHERE workspace_id=p_workspace_id AND idempotency_key=p_mission_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Mission persistence failed';END IF;
 IF m.agent_id IS DISTINCT FROM p_director_id OR m.department_id IS DISTINCT FROM p_department_id OR m.created_by IS DISTINCT FROM p_created_by OR m.title IS DISTINCT FROM p_mission_title OR m.objective IS DISTINCT FROM p_objective THEN RAISE EXCEPTION 'Mission metadata mismatch';END IF;
 old_tasks:=m.input_context->'cooTasks';
 IF old_tasks IS NOT NULL AND old_tasks<>'null'::jsonb AND jsonb_typeof(old_tasks)<>'array' THEN RAISE EXCEPTION 'Mission task catalogue must be an array';END IF;
 IF jsonb_typeof(old_tasks)='array' AND jsonb_array_length(old_tasks)<>jsonb_array_length(p_tasks) THEN RAISE EXCEPTION 'Task catalogue count mismatch';END IF;
 FOR task IN SELECT value FROM jsonb_array_elements(p_tasks) LOOP
  idx:=idx+1;tkey:=task->>'task_key';
  priority_text:=task->>'priority';
  IF task->'priority' IS NULL OR task->'priority'='null'::jsonb THEN expected_priority:=3;
  ELSE
   IF jsonb_typeof(task->'priority')<>'number' OR priority_text !~ '^[1-5]
  IF jsonb_typeof(task->'task_key')<>'string' OR tkey IS NULL OR tkey<>btrim(tkey) OR length(tkey)<4 OR length(tkey)>180 THEN RAISE EXCEPTION 'Invalid task key';END IF;
  IF tkey=ANY(seen_task_keys) THEN RAISE EXCEPTION 'Duplicate task key';END IF;
  seen_task_keys:=array_append(seen_task_keys,tkey);
  IF jsonb_typeof(task->'title')<>'string' OR task->>'title' IS NULL OR length(btrim(task->>'title'))=0 THEN RAISE EXCEPTION 'Invalid task title';END IF;
  IF task->'description' IS NOT NULL AND task->'description'<>'null'::jsonb AND jsonb_typeof(task->'description')<>'string' THEN RAISE EXCEPTION 'Invalid task description';END IF;
  IF jsonb_typeof(old_tasks)='array' THEN
   old_task:=old_tasks->(idx-1);
   IF jsonb_typeof(old_task)<>'object' OR old_task->>'id' IS NULL OR
      (old_task->>'title' IS NOT NULL AND old_task->>'title' IS DISTINCT FROM task->>'title') OR
      (old_task->>'description' IS NOT NULL AND old_task->>'description' IS DISTINCT FROM COALESCE(task->>'description','')) OR
      (old_task->>'taskKey' IS NOT NULL AND old_task->>'taskKey' IS DISTINCT FROM tkey) OR
      (old_task->>'priority' IS NOT NULL AND (old_task->>'priority')::integer IS DISTINCT FROM expected_priority) OR
      (old_task->>'dueAt' IS NOT NULL AND (old_task->>'dueAt')::timestamptz IS DISTINCT FROM expected_due_at) THEN RAISE EXCEPTION 'Task catalogue metadata mismatch';END IF;
  END IF;
  tid:=NULL;
  IF jsonb_typeof(old_tasks)='array' THEN
   IF jsonb_array_length(old_tasks)>=idx THEN
    tid:=(old_tasks->(idx-1)->>'id')::uuid;
    UPDATE public.afe_operational_tasks SET coo_task_key=tkey WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key IS NULL;
   END IF;
  END IF;
  IF tid IS NULL OR NOT EXISTS(SELECT 1 FROM public.afe_operational_tasks WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key=tkey) THEN
   INSERT INTO public.afe_operational_tasks(workspace_id,mission_id,department_id,title,description,priority,assigned_agent_id,due_at,created_by,coo_task_key)
   VALUES(p_workspace_id,m.id,p_department_id,task->>'title',COALESCE(task->>'description',''),expected_priority,p_director_id,expected_due_at,p_created_by,tkey)
   ON CONFLICT(workspace_id,mission_id,coo_task_key) WHERE coo_task_key IS NOT NULL DO NOTHING;
  END IF;
  SELECT id INTO tid FROM public.afe_operational_tasks WHERE workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key=tkey;
  IF tid IS NULL THEN RAISE EXCEPTION 'Task persistence failed';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.afe_operational_tasks WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND department_id=p_department_id AND assigned_agent_id=p_director_id AND created_by IS NOT DISTINCT FROM p_created_by AND coo_task_key=tkey AND title IS NOT DISTINCT FROM task->>'title' AND description IS NOT DISTINCT FROM COALESCE(task->>'description','') AND priority=expected_priority AND due_at IS NOT DISTINCT FROM expected_due_at) THEN RAISE EXCEPTION 'Task metadata mismatch';END IF;
  tasks:=tasks||jsonb_build_array(jsonb_build_object('id',tid,'title',task->>'title','description',COALESCE(task->>'description',''),'taskKey',tkey,'priority',expected_priority,'dueAt',expected_due_at));n:=n+1;
 END LOOP;
 UPDATE public.afe_agent_missions SET input_context=COALESCE(p_input_context,'{}')||jsonb_build_object('cooTasks',tasks),updated_at=now() WHERE id=m.id;
 IF NOT EXISTS(SELECT 1 FROM public.afe_agent_events WHERE workspace_id=p_workspace_id AND mission_id=m.id AND event_type='coo.delegation.dispatched' AND payload->>'cooRunId'=p_run_id::text) THEN
  INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,actor_id,event_type,payload) VALUES(p_workspace_id,m.id,r.coo_agent_id,'agent',r.coo_agent_id,'coo.delegation.dispatched',jsonb_build_object('cooRunId',p_run_id,'departmentSlug',d.slug,'taskCount',n,'atomic',true));
 END IF;
 RETURN jsonb_build_object('mission',to_jsonb(m),'cooTasks',tasks,'taskCount',n);
END;$$;
 THEN RAISE EXCEPTION 'Invalid task priority';END IF;
   expected_priority:=priority_text::smallint;
  END IF;
  due_text:=task->>'due_at';
  IF task->'due_at' IS NULL OR task->'due_at'='null'::jsonb THEN expected_due_at:=p_due_at;
  ELSE
   IF jsonb_typeof(task->'due_at')<>'string' OR due_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})
  IF jsonb_typeof(task->'task_key')<>'string' OR tkey IS NULL OR tkey<>btrim(tkey) OR length(tkey)<4 OR length(tkey)>180 THEN RAISE EXCEPTION 'Invalid task key';END IF;
  IF tkey=ANY(seen_task_keys) THEN RAISE EXCEPTION 'Duplicate task key';END IF;
  seen_task_keys:=array_append(seen_task_keys,tkey);
  IF jsonb_typeof(task->'title')<>'string' OR task->>'title' IS NULL OR length(btrim(task->>'title'))=0 THEN RAISE EXCEPTION 'Invalid task title';END IF;
  IF task->'description' IS NOT NULL AND task->'description'<>'null'::jsonb AND jsonb_typeof(task->'description')<>'string' THEN RAISE EXCEPTION 'Invalid task description';END IF;
  IF jsonb_typeof(old_tasks)='array' THEN
   old_task:=old_tasks->(idx-1);
   IF jsonb_typeof(old_task)<>'object' OR old_task->>'id' IS NULL OR
      (old_task->>'title' IS NOT NULL AND old_task->>'title' IS DISTINCT FROM task->>'title') OR
      (old_task->>'description' IS NOT NULL AND old_task->>'description' IS DISTINCT FROM COALESCE(task->>'description','')) OR
      (old_task->>'taskKey' IS NOT NULL AND old_task->>'taskKey' IS DISTINCT FROM tkey) OR
      (old_task->>'priority' IS NOT NULL AND (old_task->>'priority')::integer IS DISTINCT FROM expected_priority) OR
      (old_task->>'dueAt' IS NOT NULL AND (old_task->>'dueAt')::timestamptz IS DISTINCT FROM expected_due_at) THEN RAISE EXCEPTION 'Task catalogue metadata mismatch';END IF;
  END IF;
  tid:=NULL;
  IF jsonb_typeof(old_tasks)='array' THEN
   IF jsonb_array_length(old_tasks)>=idx THEN
    tid:=(old_tasks->(idx-1)->>'id')::uuid;
    UPDATE public.afe_operational_tasks SET coo_task_key=tkey WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key IS NULL;
   END IF;
  END IF;
  IF tid IS NULL OR NOT EXISTS(SELECT 1 FROM public.afe_operational_tasks WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key=tkey) THEN
   INSERT INTO public.afe_operational_tasks(workspace_id,mission_id,department_id,title,description,priority,assigned_agent_id,due_at,created_by,coo_task_key)
   VALUES(p_workspace_id,m.id,p_department_id,task->>'title',COALESCE(task->>'description',''),expected_priority,p_director_id,expected_due_at,p_created_by,tkey)
   ON CONFLICT(workspace_id,mission_id,coo_task_key) WHERE coo_task_key IS NOT NULL DO NOTHING;
  END IF;
  SELECT id INTO tid FROM public.afe_operational_tasks WHERE workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key=tkey;
  IF tid IS NULL THEN RAISE EXCEPTION 'Task persistence failed';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.afe_operational_tasks WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND department_id=p_department_id AND assigned_agent_id=p_director_id AND created_by IS NOT DISTINCT FROM p_created_by AND coo_task_key=tkey AND title IS NOT DISTINCT FROM task->>'title' AND description IS NOT DISTINCT FROM COALESCE(task->>'description','') AND priority=expected_priority AND due_at IS NOT DISTINCT FROM expected_due_at) THEN RAISE EXCEPTION 'Task metadata mismatch';END IF;
  tasks:=tasks||jsonb_build_array(jsonb_build_object('id',tid,'title',task->>'title','description',COALESCE(task->>'description',''),'taskKey',tkey,'priority',expected_priority,'dueAt',expected_due_at));n:=n+1;
 END LOOP;
 UPDATE public.afe_agent_missions SET input_context=COALESCE(p_input_context,'{}')||jsonb_build_object('cooTasks',tasks),updated_at=now() WHERE id=m.id;
 IF NOT EXISTS(SELECT 1 FROM public.afe_agent_events WHERE workspace_id=p_workspace_id AND mission_id=m.id AND event_type='coo.delegation.dispatched' AND payload->>'cooRunId'=p_run_id::text) THEN
  INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,actor_id,event_type,payload) VALUES(p_workspace_id,m.id,r.coo_agent_id,'agent',r.coo_agent_id,'coo.delegation.dispatched',jsonb_build_object('cooRunId',p_run_id,'departmentSlug',d.slug,'taskCount',n,'atomic',true));
 END IF;
 RETURN jsonb_build_object('mission',to_jsonb(m),'cooTasks',tasks,'taskCount',n);
END;$$;
 THEN RAISE EXCEPTION 'Invalid task due_at';END IF;
   expected_due_at:=due_text::timestamptz;
  END IF;
  IF jsonb_typeof(task->'task_key')<>'string' OR tkey IS NULL OR tkey<>btrim(tkey) OR length(tkey)<4 OR length(tkey)>180 THEN RAISE EXCEPTION 'Invalid task key';END IF;
  IF tkey=ANY(seen_task_keys) THEN RAISE EXCEPTION 'Duplicate task key';END IF;
  seen_task_keys:=array_append(seen_task_keys,tkey);
  IF jsonb_typeof(task->'title')<>'string' OR task->>'title' IS NULL OR length(btrim(task->>'title'))=0 THEN RAISE EXCEPTION 'Invalid task title';END IF;
  IF task->'description' IS NOT NULL AND task->'description'<>'null'::jsonb AND jsonb_typeof(task->'description')<>'string' THEN RAISE EXCEPTION 'Invalid task description';END IF;
  IF jsonb_typeof(old_tasks)='array' THEN
   old_task:=old_tasks->(idx-1);
   IF jsonb_typeof(old_task)<>'object' OR old_task->>'id' IS NULL OR
      (old_task->>'title' IS NOT NULL AND old_task->>'title' IS DISTINCT FROM task->>'title') OR
      (old_task->>'description' IS NOT NULL AND old_task->>'description' IS DISTINCT FROM COALESCE(task->>'description','')) OR
      (old_task->>'taskKey' IS NOT NULL AND old_task->>'taskKey' IS DISTINCT FROM tkey) OR
      (old_task->>'priority' IS NOT NULL AND (old_task->>'priority')::integer IS DISTINCT FROM expected_priority) OR
      (old_task->>'dueAt' IS NOT NULL AND (old_task->>'dueAt')::timestamptz IS DISTINCT FROM expected_due_at) THEN RAISE EXCEPTION 'Task catalogue metadata mismatch';END IF;
  END IF;
  tid:=NULL;
  IF jsonb_typeof(old_tasks)='array' THEN
   IF jsonb_array_length(old_tasks)>=idx THEN
    tid:=(old_tasks->(idx-1)->>'id')::uuid;
    UPDATE public.afe_operational_tasks SET coo_task_key=tkey WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key IS NULL;
   END IF;
  END IF;
  IF tid IS NULL OR NOT EXISTS(SELECT 1 FROM public.afe_operational_tasks WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key=tkey) THEN
   INSERT INTO public.afe_operational_tasks(workspace_id,mission_id,department_id,title,description,priority,assigned_agent_id,due_at,created_by,coo_task_key)
   VALUES(p_workspace_id,m.id,p_department_id,task->>'title',COALESCE(task->>'description',''),expected_priority,p_director_id,expected_due_at,p_created_by,tkey)
   ON CONFLICT(workspace_id,mission_id,coo_task_key) WHERE coo_task_key IS NOT NULL DO NOTHING;
  END IF;
  SELECT id INTO tid FROM public.afe_operational_tasks WHERE workspace_id=p_workspace_id AND mission_id=m.id AND coo_task_key=tkey;
  IF tid IS NULL THEN RAISE EXCEPTION 'Task persistence failed';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.afe_operational_tasks WHERE id=tid AND workspace_id=p_workspace_id AND mission_id=m.id AND department_id=p_department_id AND assigned_agent_id=p_director_id AND created_by IS NOT DISTINCT FROM p_created_by AND coo_task_key=tkey AND title IS NOT DISTINCT FROM task->>'title' AND description IS NOT DISTINCT FROM COALESCE(task->>'description','') AND priority=expected_priority AND due_at IS NOT DISTINCT FROM expected_due_at) THEN RAISE EXCEPTION 'Task metadata mismatch';END IF;
  tasks:=tasks||jsonb_build_array(jsonb_build_object('id',tid,'title',task->>'title','description',COALESCE(task->>'description',''),'taskKey',tkey,'priority',expected_priority,'dueAt',expected_due_at));n:=n+1;
 END LOOP;
 UPDATE public.afe_agent_missions SET input_context=COALESCE(p_input_context,'{}')||jsonb_build_object('cooTasks',tasks),updated_at=now() WHERE id=m.id;
 IF NOT EXISTS(SELECT 1 FROM public.afe_agent_events WHERE workspace_id=p_workspace_id AND mission_id=m.id AND event_type='coo.delegation.dispatched' AND payload->>'cooRunId'=p_run_id::text) THEN
  INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,actor_id,event_type,payload) VALUES(p_workspace_id,m.id,r.coo_agent_id,'agent',r.coo_agent_id,'coo.delegation.dispatched',jsonb_build_object('cooRunId',p_run_id,'departmentSlug',d.slug,'taskCount',n,'atomic',true));
 END IF;
 RETURN jsonb_build_object('mission',to_jsonb(m),'cooTasks',tasks,'taskCount',n);
END;$$;
