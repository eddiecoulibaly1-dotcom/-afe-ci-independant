import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = new URL("../supabase/migrations/20261129040500_afe_ci_coo_lease_audit_append_only_e13_14.sql", import.meta.url);
const lifecycleMigration = new URL("../supabase/migrations/20261129023500_afe_ci_coo_lease_lifecycle_audit_e13_11.sql", import.meta.url);

test("E13.14 revokes all direct access and grants service-role read-only access", async () => {
  const sql = await readFile(migration, "utf8");
  const revoke = sql.indexOf("REVOKE ALL ON TABLE public.afe_coo_lease_lifecycle_events FROM PUBLIC, anon, authenticated, service_role");
  const grant = sql.indexOf("GRANT SELECT ON TABLE public.afe_coo_lease_lifecycle_events TO service_role");
  assert.ok(revoke >= 0 && grant > revoke, "revoke all before granting SELECT only");
  assert.doesNotMatch(sql, /GRANT[^;]*\b(INSERT|UPDATE|DELETE|TRUNCATE)\b[^;]*TO service_role/i);
});

test("E13.11 keeps RLS enabled and trigger writes behind SECURITY DEFINER", async () => {
  const sql = await readFile(lifecycleMigration, "utf8");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path = public, pg_temp/);
});

test("E13.14 is non-destructive and transaction-wrapped", async () => {
  const sql = await readFile(migration, "utf8");
  assert.match(sql, /^\s*(?:--[^\n]*\n)*BEGIN;/);
  assert.match(sql, /COMMIT;\s*$/);
  assert.doesNotMatch(sql, /\b(DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE)\b/i);
});
