import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workerUrl = new URL("../src/autonomous-agents/worker.ts", import.meta.url);
const publicationMigrationUrl = new URL("../supabase/migrations/20261129052847_afe_ci_coo_atomic_result_publication_e13_15.sql", import.meta.url);
const taskSyncMigrationUrl = new URL("../supabase/migrations/20261126100000_coo_orchestration_atomicity_and_resume.sql", import.meta.url);
const evidencePreservationMigrationUrl = new URL("../supabase/migrations/20261129053138_afe_ci_coo_atomic_result_publication_e13_15_evidence_preservation.sql", import.meta.url);

test("mission worker requires a substantive summary, analysis and concrete deliverables before completion", async () => {
  const source = await readFile(workerUrl, "utf8");
  assert.match(source, /function validateMissionDeliverables/);
  assert.match(source, /synthèse opérationnelle vérifiable est obligatoire/);
  assert.match(source, /Analyse insuffisante/);
  assert.match(source, /Livrable absent ou trop sommaire/);
  assert.equal((source.match(/validateMissionDeliverables\\(output\\)/g) ?? []).length, 2);
});

test("a completed operational task must provide a concrete task-level deliverable", async () => {
  const source = await readFile(workerUrl, "utf8");
  assert.match(source, /deliverable:\\s*string/);
  assert.match(source, /deliverable:\\{type:"string"\\}/);
  assert.match(source, /Chaque tâche terminée doit fournir un livrable concret/);
  assert.match(source, /Chaque tâche terminée doit fournir un livrable concret : /);
});

test("deliverables, independent review, task state and COO handoff use one atomic publication RPC", async () => {
  const source = await readFile(workerUrl, "utf8");
  const migration = await readFile(publicationMigrationUrl, "utf8");
  const evidencePreservation = await readFile(evidencePreservationMigrationUrl, "utf8");
  assert.match(source, /function missionDeliverablesEventPayload/);
  assert.match(source, /function missionReviewEventPayload/);
  assert.match(source, /rpc\\/publish_coo_mission_results_atomic/);
  assert.match(source, /isTransientAtomicPublicationError/);
  assert.match(source, /await db<any>\\(\\"rpc\\/publish_coo_mission_results_atomic\\",publicationRequest\\)/);
  assert.equal((source.match(/const reviewReport=await recordMissionReview\\(claim,mission,output,provider\\)/g) ?? []).length, 2);
  assert.equal((source.match(/await syncCooTaskResults\\(claim,mission,output,reviewReport,heartbeat\\)/g) ?? []).length, 2);
  assert.equal(source.includes("await recordMissionDeliverables(claim,output)"), false);
  assert.equal(source.includes("finish_afe_agent_mission"), false);
  assert.match(migration, /mission\\.deliverables\\.submitted/);
  assert.match(migration, /mission\\.evidence\\.reviewed/);
  assert.match(migration, /mission\\.awaiting_coo_validation/);
  assert.match(migration, /apply_coo_task_results_atomic/);
  assert.match(evidencePreservation, /completion_evidence=CASE WHEN x\\.value->>\\'status\\'=\\'done\\' THEN/);
  assert.match(evidencePreservation, /ELSE t\\.completion_evidence END/);
  assert.match(evidencePreservation, /completion_exception_reason=CASE WHEN x\\.value->>\\'status\\'=\\'done\\' THEN NULL ELSE t\\.completion_exception_reason END/);
  assert.match(migration, /lease_token=NULL,lease_expires_at=NULL/);
  assert.match(migration, /m\\.result=p_mission_result/);
  assert.match(migration, /idempotent/);
});

test("partial or blocked task results are atomically paused and not handed to COO validation", async () => {
  const source = await readFile(workerUrl, "utf8");
  const migration = await readFile(publicationMigrationUrl, "utf8");
  const taskSyncMigration = await readFile(taskSyncMigrationUrl, "utf8");
  assert.match(source, /execution_state:"partial"/);
  assert.match(source, /blocked_task_count/);
  assert.match(source, /mission_progress_percent/);
  assert.match(taskSyncMigration, /coo\\.tasks\\.incomplete/);
  assert.match(migration, /p_submission_mode='partial'/);
  assert.match(migration, /p_submission_mode='awaiting_validation'/);
});
