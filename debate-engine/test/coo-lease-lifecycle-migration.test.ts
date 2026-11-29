import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = new URL("../supabase/migrations/20261129023500_afe_ci_coo_lease_lifecycle_audit_e13_11.sql", import.meta.url);

test("E13.11 migration adds append-only lease lifecycle audit without destructive data operations", async () => {
  const sql = await readFile(migration, "utf8");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS lease_fencing_token bigint NOT NULL DEFAULT 0/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS lease_owner_id uuid/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.afe_coo_lease_lifecycle_events/);
  assert.match(sql, /ALTER TABLE public\.afe_coo_lease_lifecycle_events ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.afe_coo_lease_lifecycle_events FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT SELECT ON TABLE public\.afe_coo_lease_lifecycle_events TO service_role/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.afe_coo_lease_lifecycle_before_write\(\) TO service_role/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.afe_coo_lease_lifecycle_after_write\(\) TO service_role/);
  assert.match(sql, /BEFORE INSERT OR UPDATE OF lease_token/);
  assert.match(sql, /AFTER UPDATE OF lease_token, lease_expires_at, status, attempt_count/);
  assert.match(sql, /mission\.lease_acquired/);
  assert.match(sql, /mission\.lease_renewed/);
  assert.match(sql, /mission\.lease_released/);
  assert.match(sql, /md5\(NEW\.lease_token::text\)/);
  assert.match(sql, /leaseTokenFingerprint/);
  assert.match(sql, /migration_backfill/);
  assert.match(sql, /lease_fencing_token = 1, lease_owner_id = gen_random_uuid\(\)/);
  assert.match(sql, /NOT EXISTS/);
  assert.doesNotMatch(sql, /DROP TABLE|DELETE FROM|TRUNCATE/i);
  assert.doesNotMatch(sql, /lease_token[^\n]*\n[^\n]*payload/i);
});

test("E13.11 lease audit migration is explicitly Preview/Test-only and not auto-applied", async () => {
  const sql = await readFile(migration, "utf8");
  assert.match(sql, /PREVIEW\/TEST ONLY until database isolation is explicitly confirmed/);
  const readme = await readFile(new URL("../docs/E13.11_LEASE_LIFECYCLE_AUDIT.md", import.meta.url), "utf8");
  assert.match(readme, /not been applied/i);
  assert.match(readme, /isolation/i);
});
