import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const migrationPath = fileURLToPath(new URL("../supabase/migrations/20261126100000_coo_orchestration_atomicity_and_resume.sql", import.meta.url));
const platformPath = fileURLToPath(new URL("../src/coo-platform.ts", import.meta.url));
const migration = readFileSync(migrationPath, "utf8").replace(/\\s+/g, " ").toLowerCase();
const platform = readFileSync(platformPath, "utf8").replace(/\\s+/g, " ");

test("E13.67: dispatch RPC contract is defined with the caller's named parameters", () => {
  assert.match(migration, /function public\\.dispatch_coo_workstream_atomic\\s*\\(\\s*p_workspace_id uuid\\s*,\\s*p_run_id uuid/);
  for (const name of ["p_department_id", "p_director_id", "p_created_by", "p_mission_title", "p_objective", "p_input_context", "p_priority", "p_autonomy_level", "p_due_at", "p_mission_key", "p_tasks"]) {
    assert.match(migration, new RegExp(name + "\\s"));
    assert.match(platform, new RegExp(name + "\\s*:"));
  }
  assert.match(platform, /rpc\\/dispatch_coo_workstream_atomic/);
});

test("E13.67: dispatch transaction validates bounded task arrays and workspace-scoped run/dept/director", () => {
  assert.match(migration, /jsonb_array_length\\(p_tasks\\)<1 or jsonb_array_length\\(p_tasks\\)>8/);
  assert.match(migration, /where id=p_run_id and workspace_id=p_workspace_id for update/);
  assert.match(migration, /where id=p_department_id and workspace_id=p_workspace_id and active/);
  assert.match(migration, /where id=p_director_id and workspace_id=p_workspace_id and department_id=p_department_id and status='active'/);
});

test("E13.67: stable task key and conflict handling protect dispatch retries", () => {
  assert.match(migration, /add column if not exists coo_task_key text/);
  assert.match(migration, /create unique index if not exists afe_operational_tasks_coo_task_key_uq/);
  assert.match(migration, /on conflict\\(workspace_id,mission_id,coo_task_key\\) where coo_task_key is not null do nothing/);
  assert.match(migration, /on conflict\\(workspace_id,idempotency_key\\) do nothing/);
});

test("E13.67: task-results RPC validates lease, complete unique task coverage, and completion evidence", () => {
  assert.match(migration, /function public\\.apply_coo_task_results_atomic\\s*\\(p_workspace_id uuid,p_mission_id uuid,p_lease_token uuid/);
  assert.match(migration, /lease_expires_at>now\\(\\) for update/);
  assert.match(migration, /count\\(distinct x\\.value->>'taskid'\\)/);
  assert.match(migration, /task results coverage mismatch/);
  assert.match(migration, /completed task requires full progress and deliverable/);
  assert.match(migration, /blocked task requires reason/);
});

test("E13.67: RPC access is server-only and schema search path is fixed", () => {
  for (const fn of ["dispatch_coo_workstream_atomic", "apply_coo_task_results_atomic"]) {
    assert.match(migration, new RegExp("revoke all on function public\\." + fn + "\\("));
    assert.match(migration, new RegExp("grant execute on function public\\." + fn + "\\("));
  }
  assert.match(migration, /from public,anon,authenticated/);
  assert.match(migration, /to service_role/);
  assert.match(migration, /security definer set search_path=public,pg_temp/);
});
