import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root=new URL("../",import.meta.url);
const migration=await readFile(new URL("supabase/migrations/20261105233000_autonomous_agents_p1_p6_controls.sql",root),"utf8");
const worker=await readFile(new URL("src/autonomous-agents/worker.ts",root),"utf8");
const retryPolicy=await readFile(new URL("src/autonomous-agents/retry-policy.ts",root),"utf8");
const config=JSON.parse(await readFile(new URL("vercel.json",root),"utf8"));

test("mission claims are serialized with SKIP LOCKED and expiring leases",()=>{
 assert.match(migration,/FOR UPDATE SKIP LOCKED/);
 assert.match(migration,/lease_expires_at=now\(\)\+make_interval/);
 assert.match(migration,/lease_token=gen_random_uuid\(\)/);
});

test("mission completion is fenced by the current lease token",()=>{
 assert.match(migration,/WHERE id=p_mission_id AND status='running' AND lease_token=p_lease_token/);
 assert.match(worker,/lease_token=eq/);
 assert.equal(worker.includes("finish_afe_agent_mission"),false);
 assert.match(worker,/status:"paused",result:pendingResult/);
});

test("worker is server authenticated and never trusts browser session identity",()=>{
 assert.match(worker,/timingSafeEqual/);
 assert.match(worker,/Authorization/);
 assert.match(worker,/AGENT_WORKER_SECRET\?\?process\.env\.CRON_SECRET/);
});

test("worker retries are bounded and use increasing delay",()=>{
 assert.match(worker,/attempt>=maxAttempts/);
 assert.match(worker,/select=attempt_count,max_attempts/);
 assert.ok(worker.includes("lease_expires_at=gt."));
 assert.match(retryPolicy,/Math\.pow\(2/);
 assert.match(worker,/computeRetryDelaySeconds\(attempt,900,classification\.retryAfterSeconds\)/);
 assert.match(worker,/status:terminal\?"failed":"queued"/);
});

test("Vercel invokes the worker independently of the browser",()=>{
 assert.deepEqual(config.crons,[{path:"/internal/agent-worker",schedule:"* * * * *"},{path:"/internal/coo-report-worker",schedule:"0 8 * * *"},{path:"/internal/coo-dependency-worker",schedule:"*/5 * * * *"}]);
});

test("worker reaps abandoned leases before claiming new work and tolerates one transient renewal failure",()=>{
 assert.ok(worker.includes("rpc/reap_expired_afe_agent_mission_leases"));
 assert.ok(worker.includes("failures>=2"));
});

test("COO task results are synchronized through one lease-fenced atomic RPC", async()=>{
 assert.match(worker,/rpc\/apply_coo_task_results_atomic/);
 assert.match(worker,/p_lease_token:claim\.lease_token/);
 assert.doesNotMatch(worker,/afe_operational_tasks\?id=eq\./);
});


test("worker failure diagnostics never persist or return raw provider error text", () => {
  assert.match(worker, /const safeCode=safeCooFailureCode\(classification\.code\)/);
  assert.match(worker, /const message=safeCooFailureMessage\(safeCode\)/);
  assert.match(worker, /error_message:extra\.errorCode\?safeCooFailureMessage\(extra\.errorCode\):null/);
  assert.match(worker, /failure_code:safeCode/);
  assert.match(worker, /failureCode:safeCode/);
  assert.match(worker, /error:safeMessage,code:safeCode/);
  assert.doesNotMatch(worker, /error:error instanceof Error\?error\.message/);
  assert.doesNotMatch(worker, /error_message:extra\.error\?/);
});
