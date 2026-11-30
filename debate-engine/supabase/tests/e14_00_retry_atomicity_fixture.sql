-- Disposable PostgreSQL fixture for COO E14.00 integration tests only.
-- Runs inside the ephemeral postgres:16 service created by the dedicated workflow.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE TABLE public.afe_agent_missions (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  status text NOT NULL,
  lease_token uuid,
  lease_expires_at timestamptz,
  attempt_count integer NOT NULL,
  max_attempts integer NOT NULL,
  failure_code text,
  failure_message text,
  run_after timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.afe_agent_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  mission_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  actor_type text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.afe_agent_missions TO service_role;
GRANT SELECT, INSERT ON public.afe_agent_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.afe_agent_events_id_seq TO service_role;
