import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../supabase/migrations/20261129055055_afe_ci_coo_atomic_result_contract_hardening_e13_16.sql", import.meta.url), "utf8");

test("atomic publication enforces exact correlation ids and object payloads", () => {
  assert.match(sql, /p_review_event_payload->>'publicationId' IS DISTINCT FROM p_publication_id::text/);
  assert.match(sql, /p_deliverables_event_payload->>'publicationId' IS DISTINCT FROM p_publication_id::text/);
  assert.match(sql, /jsonb_typeof\(p_review_event_payload\) IS DISTINCT FROM 'object'/);
  assert.match(sql, /jsonb_typeof\(p_deliverables_event_payload\) IS DISTINCT FROM 'object'/);
});

test("atomic publication fails closed on task-context and persisted-row drift", () => {
  assert.match(sql, /count\(DISTINCT e\.value->>'id'\)/);
  assert.match(sql, /v_mission_task_count<>v_expected_count/);
  assert.match(sql, /v_matching_task_count<>v_expected_count/);
  assert.match(sql, /GET DIAGNOSTICS v_updated_count=ROW_COUNT/);
  assert.match(sql, /v_updated_count<>v_expected_count/);
});

test("atomic publication validates task status, integer progress and completion evidence before mutation", () => {
  assert.match(sql, /jsonb_typeof\(x\.value->'progressPercent'\) IS DISTINCT FROM 'number'/);
  assert.match(sql, /v_progress_numeric<>trunc\(v_progress_numeric\)/);
  assert.match(sql, /v_progress_numeric<0 OR v_progress_numeric>100/);
  assert.match(sql, /v_status='done' AND \(v_progress_int<>100/);
  assert.match(sql, /v_status='blocked' AND length\(btrim\(COALESCE\(r->>'blockedReason',''\)\)\)=0/);
});

test("idempotent retries cannot change complete/partial mode and partial progress is DB-derived", () => {
  assert.match(sql, /Idempotent publication mode does not match committed result/);
  assert.match(sql, /m\.result->'coo_review'->>'status'='pending'/);
  assert.match(sql, /m\.result->>'execution_state'='partial'/);
  assert.match(sql, /round\(v_sum_progress::numeric\/v_expected_count\)::integer/);
  assert.match(sql, /jsonb_build_object\('execution_state','partial','blocked_task_count',v_blocked,'mission_progress_percent',v_progress\)/);
});

test("complete handoff and partial publication cannot be mislabeled", () => {
  assert.match(sql, /v_incomplete<>0/);
  assert.match(sql, /v_expected_count=0 OR v_incomplete=0/);
  assert.match(sql, /mission\.awaiting_coo_validation/);
  assert.match(sql, /mission\.deliverables\.submitted/);
  assert.match(sql, /mission\.evidence\.reviewed/);
});
