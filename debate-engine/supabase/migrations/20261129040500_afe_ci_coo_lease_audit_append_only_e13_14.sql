-- E13.14: enforce read-only access for the lease lifecycle audit table.
-- The SECURITY DEFINER trigger functions (owned by postgres) remain the only write path.
BEGIN;
REVOKE ALL ON TABLE public.afe_coo_lease_lifecycle_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.afe_coo_lease_lifecycle_events TO service_role;
COMMIT;
