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
REVOKE ALL ON TABLE public.afe_coo_lease_lifecycle_events FROM PUBLIC, ano...[truncated]