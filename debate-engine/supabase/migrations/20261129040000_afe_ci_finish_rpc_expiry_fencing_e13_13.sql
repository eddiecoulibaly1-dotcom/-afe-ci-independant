-- E13.13 prepared hardening: reject completion from an expired worker lease.
-- This migration is additive and must remain unapplied until Preview/Test DB isolation is confirmed.
BEGIN;

CREATE OR REPLACE FUNCTION public.finish_afe_agent_mission(p_mission_id uuid,p_lease_token uuid,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n integer;
BEGIN
 UPDATE public.afe_agent_missions SET status='completed',result=COALESCE(p_result,'{}'::jsonb),
  completed_at=now(),updated_at=now(),lease_token=NULL,lease_expires_at=NULL
 WHERE id=p_mission_id AND status='running' AND lease_token=p_lease_token AND lease_expires_at>now();
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n=1 THEN INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)
  SELECT workspace_id,id,agent_id,'worker','mission.completed',COALESCE(p_result,'{}'::jsonb) FROM public.afe_agent_missions WHERE id=p_mission_id;
 END IF;
 RETURN n=1;
END $$;
REVOKE ALL ON FUNCTION public.finish_afe_agent_mission(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_afe_agent_mission(uuid,uuid,jsonb) TO service_role;

COMMIT;
