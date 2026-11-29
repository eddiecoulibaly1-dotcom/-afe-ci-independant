import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");

test("post-publication recovery verifies paused mission, cleared lease and publication correlation", () => {
  assert.match(worker, /async function reconcileCommittedPublication\(claim:Claim\)/);
  assert.match(worker, /mission\.status!=="paused"/);
  assert.match(worker, /mission\.lease_token/);
  assert.match(worker, /mission\.lease_expires_at/);
  assert.match(worker, /result\.publication_id/);
  assert.match(worker, /mission\.deliverables\.submitted/);
  assert.match(worker, /mission\.evidence\.reviewed/);
  assert.ok(worker.includes("event_type=in.(mission.deliverables.submitted,mission.evidence.reviewed,mission.awaiting_coo_validation,coo.tasks.incomplete)&select=event_type,payload,created_at&limit=500"));
  assert.match(worker, /deliverables\[0\]\.created_at!==reviews\[0\]\.created_at/);
  assert.match(worker, /event\.created_at===publishedAt/);
  assert.match(worker, /finishWorkerTick\(tick!,committedPublication\.complete\?"awaiting_validation":"paused",\{missionId:claim\.mission_id\}\)/);
});

test("complete publication recovery requires exactly one COO handoff event", () => {
  assert.ok(worker.includes("if(complete&&(handoffs.length!==1||handoffs[0].created_at!==publishedAt))return null;"));
  assert.match(worker, /result\.coo_review\?\.status==="pending"/);
  assert.match(worker, /result\.coo_review\?\.closureEligible===false/);
});

test("partial publication recovery requires atomic incomplete-task event and no COO handoff", () => {
  assert.ok(worker.includes("if(partial&&(handoffs.length!==0||!events.some(event=>event.event_type===\"coo.tasks.incomplete\"&&event.payload?.atomic===true&&event.created_at===publishedAt)))return null;"));
  assert.match(worker, /event\.event_type==="coo\.tasks\.incomplete"&&event\.payload\?\.atomic===true/);
  assert.match(worker, /result\.execution_state==="partial"/);
});

test("both global and workspace worker catch paths reconcile committed publication before retry/failure", () => {
  assert.equal((worker.match(/const committedPublication=await reconcileCommittedPublication\(claim\)/g) || []).length, 2);
  assert.match(worker, /publicationRecovered:true/);
  assert.match(worker, /awaitingCooValidation:committedPublication\.complete/);
  assert.match(worker, /paused:!committedPublication\.complete/);
  assert.match(worker, /blockedTasks:committedPublication\.blockedCount/);
  assert.match(worker, /progressPercent:committedPublication\.progressPercent/);
});
