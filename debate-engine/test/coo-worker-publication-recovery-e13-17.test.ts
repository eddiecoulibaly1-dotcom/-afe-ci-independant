import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
const verifier = await readFile(new URL("../src/autonomous-agents/publication-recovery.ts", import.meta.url), "utf8");

test("worker delegates post-commit recovery to the shared pure snapshot verifier", () => {
  assert.match(worker, /verifyCommittedPublicationSnapshot/);
  assert.match(worker, /return verifyCommittedPublicationSnapshot\(mission,events\)/);
  assert.match(worker, /async function reconcileCommittedPublication\(claim:Claim\)/);
  assert.match(worker, /catch\{return null;\}/);
  assert.match(verifier, /export function verifyCommittedPublicationSnapshot/);
});

test("both global and workspace worker error paths attempt read-only reconciliation before retry/failure", () => {
  assert.equal((worker.match(/const committedPublication=await reconcileCommittedPublication\(claim\)/g) || []).length, 2);
  assert.match(worker, /publicationRecovered:true/);
  assert.match(worker, /awaitingCooValidation:committedPublication\.complete/);
  assert.match(worker, /paused:!committedPublication\.complete/);
  assert.match(worker, /blockedTasks:committedPublication\.blockedCount/);
  assert.match(worker, /progressPercent:committedPublication\.progressPercent/);
});
