-- E13.11: append-only lease lifecycle audit and per-mission fencing epochs.
-- PREVIEW/TEST ONLY until database isolation is explicitly confirmed.
ALTER TABLE public.afe_agent_missions
  ADD COLUMN IF NOT EXISTS lease_fencing_token bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lease_owner_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.afe_agent_missions'::regclass
      AND conname = 'afe_agent_missions_lease_fencing_token_nonnegative'
  ) THEN
    ALTER TABLE public.afe_agent_missions
      ADD CONSTRAINT afe_agent_missions_lease_fencing_token_nonnegative
      CHECK (lease_fencing_token >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.afe_coo_lease_lifecycle_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mission_id uuid NOT NULL,
  agent_id uuid,
  event_type text NOT NULL CHECK (event_type IN (
    'mission.lease_acquired', 'mission.lease_replaced', 'mission.lease_renewed',
    'mission.lease_expiry_adjusted', 'mission.lease_released', 'mission.lease_state_changed'
  )),
  fencing_token bigint NOT NULL CHECK (fencing_token >= 0),
  lease_owner_id uuid,
  attempt_count integer NOT NULL CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL CHECK (max_attempts >= 1),
  lease_expires_at timestamptz,
  previous_lease_expires_at timestamptz,
  mission_status text NOT NULL,
  previous_status text,
  lease_token_fingerprint text,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS afe_coo_lease_lifecycle_mission_idx
  ON public.afe_coo_lease_lifecycle_events (workspace_id, mission_id, created_at DESC);
CREATE INDEX IF NOT EXISTS afe_coo_lease_lifecycle_workspace_idx
  ON public.afe_coo_lease_lifecycle_events (workspace_id, event_type, created_at DESC);
ALTER TABLE public.afe_coo_lease_lifecycle_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.afe_coo_lease_lifecycle_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.afe_coo_lease_lifecycle_events TO service_role;

-- Backfill active leases with a first epoch and append a non-secret acquisition record.
UPDATE public.afe_agent_missions
SET lease_fencing_token = 1, lease_owner_id = gen_random_uuid()
WHERE lease_token IS NOT NULL AND lease_fencing_token = 0 AND lease_owner_id IS NULL;

INSERT INTO public.afe_coo_lease_lifecycle_events (
  workspace_id, mission_id, agent_id, event_type, fencing_token, lease_owner_id,
  attempt_count, max_attempts, lease_expires_at, mission_status, reason, lease_token_fingerprint
)
SELECT workspace_id, id, agent_id, 'mission.lease_acquired', lease_fencing_token, lease_owner_id,
  attempt_count, max_attempts, lease_expires_at, status, 'migration_backfill', md5(lease_token::text)
FROM public.afe_agent_missions m
WHERE m.lease_token IS NOT NULL AND m.lease_fencing_token > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.afe_coo_lease_lifecycle_events e
    WHERE e.mission_id = m.id AND e.fencing_token = m.lease_fencing_token AND e.reason = 'migration_backfill'
  );

INSERT INTO public.afe_agent_events (workspace_id, mission_id, agent_id, actor_type, event_type, payload)
SELECT workspace_id, id, agent_id, 'system', 'mission.lease_acquired', jsonb_build_object(
  'leaseOwnerId', lease_owner_id, 'fencingToken', lease_fencing_token,
  'attempt', attempt_count, 'maxAttempts', max_attempts, 'leaseExpiresAt', lease_expires_at,
  'status', status, 'reason', 'migration_backfill', 'leaseTokenFingerprint', md5(lease_token::text),
  'instrumentation', 'migration_backfill'
 ) FROM public.afe_agent_missions m
WHERE m.lease_token IS NOT NULL AND m.lease_fencing_token > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.afe_agent_events e
    WHERE e.mission_id = m.id AND e.event_type = 'mission.lease_acquired'
      AND e.payload->>'reason' = 'migration_backfill'
      AND e.payload->>'fencingToken' = m.lease_fencing_token::text
  );

CREATE OR REPLACE FUNCTION public.afe_coo_lease_lifecycle_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.lease_fencing_token := GREATEST(COALESCE(NEW.lease_fencing_token, 0), 0);
    IF NEW.lease_token IS NOT NULL THEN
      NEW.lease_fencing_token := NEW.lease_fencing_token + 1;
      NEW.lease_owner_id := COALESCE(NEW.lease_owner_id, gen_random_uuid());
    ELSE
      NEW.lease_owner_id := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.lease_token IS DISTINCT FROM OLD.lease_token THEN
    IF NEW.lease_token IS NOT NULL THEN
      NEW.lease_fencing_token := GREATEST(COALESCE(OLD.lease_fencing_token, 0), 0) + 1;
      NEW.lease_owner_id := gen_random_uuid();
    ELSE
      NEW.lease_fencing_token := COALESCE(OLD.lease_fencing_token, 0);
      NEW.lease_owner_id := NULL;
    END IF;
  ELSE
    -- Callers cannot manually change the epoch or owner without a new lease token.
    NEW.lease_fencing_token := COALESCE(OLD.lease_fencing_token, 0);
    NEW.lease_owner_id := OLD.lease_owner_id;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.afe_coo_lease_lifecycle_after_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_type text;
  v_reason text;
  v_fingerprint text;
  v_payload jsonb;
  v_owner uuid;
  v_epoch bigint;
  v_expiry timestamptz;
  v_previous_expiry timestamptz;
  v_previous_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.lease_token IS NULL THEN RETURN NEW; END IF;
    v_event_type := 'mission.lease_acquired';
    v_reason := 'initial_claim';
    v_owner := NEW.lease_owner_id;
    v_epoch := NEW.lease_fencing_token;
    v_expiry := NEW.lease_expires_at;
    v_previous_expiry := NULL;
    v_previous_status := NULL;
    v_fingerprint := md5(NEW.lease_token::text);
  ELSE
    IF NEW.lease_token IS DISTINCT FROM OLD.lease_token THEN
      IF NEW.lease_token IS NOT NULL THEN
        v_event_type := CASE WHEN OLD.lease_token IS NULL THEN 'mission.lease_acquired' ELSE 'mission.lease_replaced' END;
        v_reason := CASE WHEN OLD.lease_token IS NULL THEN 'claim' ELSE 'token_replaced' END;
        v_fingerprint := md5(NEW.lease_token::text);
      ELSE
        v_event_type := 'mission.lease_released';
        v_reason := CASE
          WHEN OLD.status = 'running' AND NEW.status IN ('queued','failed') AND NEW.failure_code = 'WORKER_LEASE_EXPIRED' THEN 'worker_lease_expired_recovery'
          WHEN NEW.status = 'completed' THEN 'mission_completed'
          WHEN NEW.status = 'paused' THEN 'mission_paused'
          WHEN NEW.status = 'failed' THEN 'mission_failed'
          ELSE 'status_or_manual_release'
        END;
        v_fingerprint := md5(OLD.lease_token::text);
      END IF;
    ELSIF NEW.lease_token IS NOT NULL AND NEW.lease_expires_at IS DISTINCT FROM OLD.lease_expires_at THEN
      v_event_type := CASE
        WHEN NEW.lease_expires_at IS NOT NULL AND OLD.lease_expires_at IS NOT NULL AND NEW.lease_expires_at > OLD.lease_expires_at THEN 'mission.lease_renewed'
        ELSE 'mission.lease_expiry_adjusted'
      END;
      v_reason := CASE WHEN v_event_type = 'mission.lease_renewed' THEN 'renewal' ELSE 'expiry_adjustment' END;
      v_fingerprint := md5(NEW.lease_token::text);
    ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.lease_token IS NOT NULL THEN
      v_event_type := 'mission.lease_state_changed';
      v_reason := 'status_transition_while_leased';
      v_fingerprint := md5(NEW.lease_token::text);
    ELSE
      RETURN NEW;
    END IF;
    v_owner := COALESCE(NEW.lease_owner_id, OLD.lease_owner_id);
    v_epoch := COALESCE(NEW.lease_fencing_token, OLD.lease_fencing_token, 0);
    v_expiry := NEW.lease_expires_at;
    v_previous_expiry := OLD.lease_expires_at;
    v_previous_status := OLD.status;
  END IF;

  v_payload := jsonb_build_object(
    'leaseOwnerId', v_owner,
    'fencingToken', v_epoch,
    'attempt', NEW.attempt_count,
    'maxAttempts', NEW.max_attempts,
    'leaseExpiresAt', v_expiry,
    'previousLeaseExpiresAt', v_previous_expiry,
    'status', NEW.status,
    'previousStatus', v_previous_status,
    'reason', v_reason,
    'leaseTokenFingerprint', v_fingerprint,
    'instrumentation', 'db_trigger'
  );

  INSERT INTO public.afe_coo_lease_lifecycle_events (
    workspace_id, mission_id, agent_id, event_type, fencing_token, lease_owner_id,
    attempt_count, max_attempts, lease_expires_at, previous_lease_expires_at,
    mission_status, previous_status, lease_token_fingerprint, reason
  ) VALUES (
    NEW.workspace_id, NEW.id, NEW.agent_id, v_event_type, v_epoch, v_owner,
    NEW.attempt_count, NEW.max_attempts, v_expiry, v_previous_expiry,
    NEW.status, v_previous_status, v_fingerprint, v_reason
  );

  INSERT INTO public.afe_agent_events (
    workspace_id, mission_id, agent_id, actor_type, event_type, payload
  ) VALUES (
    NEW.workspace_id, NEW.id, NEW.agent_id, 'system', v_event_type, v_payload
  );
  RETURN NEW;
END $$;


REVOKE ALL ON FUNCTION public.afe_coo_lease_lifecycle_before_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.afe_coo_lease_lifecycle_after_write() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.afe_coo_lease_lifecycle_before_write() TO service_role;
GRANT EXECUTE ON FUNCTION public.afe_coo_lease_lifecycle_after_write() TO service_role;
DROP TRIGGER IF EXISTS afe_coo_lease_lifecycle_before_write ON public.afe_agent_missions;
CREATE TRIGGER afe_coo_lease_lifecycle_before_write
  BEFORE INSERT OR UPDATE OF lease_token, lease_expires_at, lease_fencing_token, lease_owner_id
  ON public.afe_agent_missions
  FOR EACH ROW EXECUTE FUNCTION public.afe_coo_lease_lifecycle_before_write();
DROP TRIGGER IF EXISTS afe_coo_lease_lifecycle_after_insert ON public.afe_agent_missions;
CREATE TRIGGER afe_coo_lease_lifecycle_after_insert
  AFTER INSERT ON public.afe_agent_missions
  FOR EACH ROW EXECUTE FUNCTION public.afe_coo_lease_lifecycle_after_write();
DROP TRIGGER IF EXISTS afe_coo_lease_lifecycle_after_update ON public.afe_agent_missions;
CREATE TRIGGER afe_coo_lease_lifecycle_after_update
  AFTER UPDATE OF lease_token, lease_expires_at, status, attempt_count
  ON public.afe_agent_missions
  FOR EACH ROW EXECUTE FUNCTION public.afe_coo_lease_lifecycle_after_write();
