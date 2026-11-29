import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
const coo = await readFile(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
const publicationMigration = await readFile(new URL("../supabase/migrations/20261129052847_afe_ci_coo_atomic_result_publication_e13_15.sql", import.meta.url), "utf8");

test("both worker paths compute review and publish evidence/results through one transaction", () => {
  assert.equal(worker.split("const reviewReport=await recordMissionReview(claim,mission,output,provider)").length - 1, 2);
  assert.equal(worker.split("await syncCooTaskResults(claim,mission,output,reviewReport,heartbeat)").length - 1, 2);
  assert.equal(worker.split("rpc/publish_coo_mission_results_atomic").length - 1, 2);
  assert.equal(worker.includes("await recordMissionDeliverables(claim,output)"), false);
  assert.ok(publicationMigration.includes("mission.deliverables.submitted"));
  assert.ok(publicationMigration.includes("mission.evidence.reviewed"));
  assert.ok(publicationMigration.includes("mission.awaiting_coo_validation"));
  assert.ok(publicationMigration.includes("apply_coo_task_results_atomic"));
});

test("mission result submission remains pending and non-closable until explicit COO review", () => {
  assert.equal(worker.split("awaitingCooValidation:true").length - 1, 2);
  assert.equal(worker.includes("completed:true"), false);
  assert.ok(worker.includes("independentReview:reviewReport"));
  assert.ok(worker.includes("closureEligible:false"));
  assert.ok(publicationMigration.includes("status='paused'"));
  assert.ok(publicationMigration.includes("closureEligible"));
});

test("COO portfolio exposes pending reviews, requested corrections, accepted reviews and findings", () => {
  assert.ok(coo.includes("reviewPending=missions.filter"));
  assert.ok(coo.includes("revisionRequired=missions.filter"));
  assert.ok(coo.includes("independentAccepted=missions.filter"));
  assert.ok(coo.includes('metric("Soumises à validation",reviewPending.length)'));
  assert.ok(coo.includes("x.result?.coo_review?.status"));
});
