import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workerUrl = new URL("../src/autonomous-agents/worker.ts", import.meta.url);
const publicationMigrationUrl = new URL("../supabase/migrations/20261129052847_afe_ci_coo_atomic_result_publication_e13_15.sql", import.meta.url);
const taskSyncMigrationUrl = new URL("../supabase/migrations/20261126100000_coo_orchestration_atomicity_and_resume.sql", import.meta.url);
const evidencePreservationMigrationUrl = new URL("../supabase/migrations/20261129053138_afe_ci_coo_atomic_result_publication_e13_15_evidence_preservation.sql", import.meta.url);

test("mission worker requires a substantive summary, analysis and concrete deliverables before completion", async () => {
  const source = await readFile(workerUrl, "utf8");
  assert.ok(source.includes("function validateMissionDeliverables"));
  assert.ok(source.includes("synthèse opérationnelle vérifiable est obligatoire"));
  assert.ok(source.includes("Analyse insuffisante"));
  assert.ok(source.includes("Livrable absent ou trop sommaire"));
  assert.equal(source.split("validateMissionDeliverables(output)").length - 1, 2);
});

test("a completed operational task must provide a concrete task-level deliverable", async () => {
  const source = await readFile(workerUrl, "utf8");
  assert.ok(source.includes("deliverable:string"));
  assert.ok(source.includes('deliverable:{type:"string"}'));
  assert.ok(source.includes("Chaque tâche terminée doit fournir un livrable concret"));
  assert.ok(source.includes("Chaque tâche terminée doit fournir un livrable concret : "));
});

test("deliverables, independent review, task state and COO handoff use one atomic publication RPC", async () => {
  const source = await readFile(workerUrl, "utf8");
  const migration = await readFile(publicationMigrationUrl, "utf8");
  const evidencePreservation = await readFile(evidencePreservationMigrationUrl, "utf8");
  assert.ok(source.includes("function missionDeliverablesEventPayload"));
  assert.ok(source.includes("function missionReviewEventPayload"));
  assert.ok(source.includes("rpc/publish_coo_mission_results_atomic"));
  assert.ok(source.includes("isTransientAtomicPublicationError"));
  assert.ok(source.includes("publicationRequest"));
  assert.equal(source.split("const reviewReport=await recordMissionReview(claim,mission,output,provider)").length - 1, 2);
  assert.equal(source.split("await syncCooTaskResults(claim,mission,output,reviewReport,heartbeat)").length - 1, 2);
  assert.equal(source.includes("await recordMissionDeliverables(claim,output)"), false);
  assert.equal(source.includes("finish_afe_agent_mission"), false);
  assert.ok(migration.includes("mission.deliverables.submitted"));
  assert.ok(migration.includes("mission.evidence.reviewed"));
  assert.ok(migration.includes("mission.awaiting_coo_validation"));
  assert.ok(migration.includes("apply_coo_task_results_atomic"));
  assert.ok(evidencePreservation.includes("ELSE t.completion_evidence END"));
  assert.ok(evidencePreservation.includes("ELSE t.completion_exception_reason END"));
  assert.ok(migration.includes("lease_token=NULL,lease_expires_at=NULL"));
  assert.ok(migration.includes("m.result=p_mission_result"));
  assert.ok(migration.includes("idempotent"));
});

test("partial or blocked task results are atomically paused and not handed to COO validation", async () => {
  const source = await readFile(workerUrl, "utf8");
  const migration = await readFile(publicationMigrationUrl, "utf8");
  const taskSyncMigration = await readFile(taskSyncMigrationUrl, "utf8");
  assert.ok(source.includes('execution_state:"partial"'));
  assert.ok(source.includes("blocked_task_count"));
  assert.ok(source.includes("mission_progress_percent"));
  assert.ok(taskSyncMigration.includes("coo.tasks.incomplete"));
  assert.ok(migration.includes("p_submission_mode='partial'"));
  assert.ok(migration.includes("p_submission_mode='awaiting_validation'"));
});

test("independent review is returned to the atomic publisher in both worker paths", async () => {
  const source = await readFile(workerUrl, "utf8");
  const migration = await readFile(publicationMigrationUrl, "utf8");
  assert.ok(source.includes('import { reviewMissionEvidence } from "./review.js"'));
  assert.ok(source.includes('const INDEPENDENT_REVIEWER_ID = "system:independent-evidence-gate"'));
  assert.ok(source.includes("missionReviewEventPayload(reviewReport,publicationId)"));
  assert.equal(source.split("const reviewReport=await recordMissionReview(claim,mission,output,provider)").length - 1, 2);
  assert.ok(migration.includes("mission.evidence.reviewed"));
  assert.ok(source.includes("closureEligible:false"));
});
