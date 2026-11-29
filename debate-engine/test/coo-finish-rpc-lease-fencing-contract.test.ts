import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261129040000_afe_ci_finish_rpc_expiry_fencing_e13_13.sql", "utf8");
const renew = readFileSync("supabase/migrations/20261109102315_coo_mission_dependencies_and_worker_lease_hardening.sql", "utf8");
const atomic = readFileSync("supabase/migrations/20261126100000_coo_orchestration_atomicity_and_resume.sql", "utf8");
const claim = readFileSync("supabase/migrations/20261106010000_autonomous_agents_p8_p9_orchestration.sql", "utf8");

function functionBody(sql: string, name: string): string {
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public." + name);
  assert.notEqual(start, -1, "missing SQL function " + name);
  const delimiter = sql.slice(start).match(/AS\s+(\$\$|')/);
  assert.ok(delimiter, "missing function body delimiter " + name);
  const marker = delimiter[1] === "$$" ? "$$;" : "END';";
  const end = sql.indexOf(marker, start);
  assert.notEqual(end, -1, "unterminated SQL function " + name);
  return sql.slice(start, end + marker.length);
}

test("E13.13 finish RPC requires running state, exact lease token and unexpired lease", () => {
  const body = functionBody(migration, "finish_afe_agent_mission");
  assert.match(body, /status='running'/);
  assert.match(body, /lease_token=p_lease_token/);
  assert.match(body, /lease_expires_at>now\(\)/);
});

test("E13.13 preserves finish RPC event and service-role contract", () => {
  assert.match(migration, /mission\.completed/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.finish_afe_agent_mission/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.finish_afe_agent_mission[\s\S]*TO service_role/);
});

test("atomic COO task-results RPC remains fenced by status, token, expiry and row lock", () => {
  const body = functionBody(atomic, "apply_coo_task_results_atomic");
  assert.match(body, /status='running'/);
  assert.match(body, /lease_token=p_lease_token/);
  assert.match(body, /lease_expires_at>now\(\)/);
  assert.match(body, /FOR UPDATE/);
});

test("lease renewal rejects expired or mismatched tokens", () => {
  const body = functionBody(renew, "renew_afe_agent_mission_lease");
  assert.match(body, /lease_token=p_lease_token/);
  assert.match(body, /lease_expires_at>now\(\)/);
  assert.match(body, /status=''running''/);
});

test("claim and recovery RPCs rotate tokens and only claim eligible missions", () => {
  const body = functionBody(claim, "claim_afe_agent_mission");
  assert.match(body, /lease_token=gen_random_uuid\(\)/);
  assert.match(body, /attempt_count=m\.attempt_count\+1/);
  assert.match(body, /FOR UPDATE SKIP LOCKED/);
  assert.match(body, /max_attempts/);
  assert.match(body, /lease_expires_at<now\(\)/);
});

test("prepared migration contains no destructive database operations", () => {
  assert.doesNotMatch(migration, /\bDROP\s+(TABLE|FUNCTION|COLUMN|SCHEMA)\b/i);
  assert.doesNotMatch(migration, /\bTRUNCATE\b/i);
  assert.doesNotMatch(migration, /\bDELETE\s+FROM\b/i);
});
