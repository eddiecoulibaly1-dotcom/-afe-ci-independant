import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
const coo = await readFile(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
const publicationMigration = await readFile(new URL("../supabase/migrations/20261129052847_afe_ci_coo_atomic_result_publication_e13_15.sql", import.meta.url), "utf8");

test("both worker paths compute review and publish evidence/results through one transaction", () => {
  assert.equal((worker.match(/const reviewReport=await recordMissionReview\\(claim,mission,output,provider\\)/g) ?? []).length, 2);
  assert.equal((worker.match(/await syncCooTaskResults\\(claim,mission,output,reviewReport,heartbeat\\)/g) ?? []).length, 2);
  assert.equal((worker.match(/rpc\\/publish_coo_mission_results_atomic/g) ?? []).length, 2);
  assert.equal(worker.includes("await recordMissionDeliverables(claim,output)"), false);
  assert.match(publicationMigration, /mission\\.deliverables\\.submitted/);
  assert.match(publicationMigration, /mission\\.evidence\\.reviewed/);
  assert.match(publicationMigration, /mission\\.awaiting_coo_validation/);
  assert.match(publicationMigration, /apply_coo_task_results_atomic/);
});

test("mission result submission remains pending and non-closable until explicit COO review", () => {
  assert.equal((worker.match(/awaitingCooValidation:true/g) ?? []).length, 2);
  assert.equal((worker.match(/completed:true/g) ?? []).length, 0);
  assert.match(worker, /independentReview:reviewReport/);
  assert.match(worker, /closureEligible:false/);
  assert.match(publicationMigration, /status='paused'/);
  assert.match(publicationMigration, /closureEligible/);
});

test("COO portfolio exposes pending reviews, requested corrections, accepted reviews and findings", () => {
  assert.match(coo, /reviewPending=missions\\.filter/);
  assert.match(coo, /revisionRequired=missions\\.filter/);
  assert.match(coo, /independentAccepted=missions\\.filter/);
  assert.match(coo, /metric\\(\\"Soumises à validation\\",reviewPending\\.length\\)/);
  assert.match(coo, /x\\.result\\?\\.coo_review\\?\\.status/);
});
