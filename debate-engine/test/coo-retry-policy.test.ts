import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { classifyRetryFailure, computeRetryDelaySeconds } from "../src/autonomous-agents/retry-policy.js";

test("E13.3 classifies timeout/network and rate limits as retryable with typed codes", () => {
  assert.equal(classifyRetryFailure(new Error("Supabase 503: unavailable")).retryable, true);
  assert.equal(classifyRetryFailure(new Error("ETIMEDOUT request timed out")).code, "TIMEOUT");
  assert.equal(classifyRetryFailure(new Error("provider rate limit retry-after: 45")).retryAfterSeconds, 45);
  assert.equal(classifyRetryFailure(new Error("Supabase 429: rate limit")).code, "RATE_LIMITED");
});

test("E13.3 rejects permanent 4xx and validation/configuration errors from retry loops", () => {
  assert.equal(classifyRetryFailure(new Error("Supabase 401: Unauthorized")).retryable, false);
  assert.equal(classifyRetryFailure(new Error("Supabase 404: not found")).retryable, false);
  assert.equal(classifyRetryFailure(new Error("Invalid mission schema")).retryable, false);
});

test("Retry-After accepts delta seconds and HTTP-date with deterministic clock", () => {
  const now = Date.parse("2026-11-30T14:00:00Z");
  assert.equal(classifyRetryFailure(new Error("provider rate limit retry-after: 45"), now).retryAfterSeconds, 45);
  assert.equal(classifyRetryFailure(new Error("provider rate limit retry-after: 45.2"), now).retryAfterSeconds, 46);
  assert.equal(classifyRetryFailure(new Error("provider rate limit retry-after: Mon, 30 Nov 2026 14:00:45 GMT"), now).retryAfterSeconds, 45);
  assert.equal(classifyRetryFailure(new Error("provider rate limit retry-after: Mon, 30 Nov 2026 13:59:00 GMT"), now).retryAfterSeconds, 0);
  assert.equal(classifyRetryFailure(new Error("provider rate limit retry-after: Mon, 30 Nov 2026 15:30:00 GMT"), now).retryAfterSeconds, 3600);
  assert.equal(classifyRetryFailure(new Error("provider rate limit retry-after: invalid-date"), now).retryAfterSeconds, undefined);
});

test("HTTP status detection ignores unrelated three-digit IDs but accepts labelled and leading codes", () => {
  assert.equal(classifyRetryFailure(new Error("HTTP 503: upstream unavailable")).code, "REMOTE_SERVER_ERROR");
  assert.equal(classifyRetryFailure(new Error("503 upstream unavailable")).code, "REMOTE_SERVER_ERROR");
  assert.equal(classifyRetryFailure(new Error("request id 503: unexpected payload")).code, "UNCLASSIFIED_TRANSIENT");
  assert.equal(classifyRetryFailure(new Error("request id 401: unexpected payload")).retryable, true);
  assert.equal(classifyRetryFailure(new Error("mission status: completed, task id 503")).code, "UNCLASSIFIED_TRANSIENT");
  assert.equal(classifyRetryFailure(new Error("status code: 503")).code, "REMOTE_SERVER_ERROR");
  assert.equal(classifyRetryFailure(new Error("Supabase error 503: unavailable")).code, "REMOTE_SERVER_ERROR");
  assert.equal(classifyRetryFailure(new Error("HTTP 401: unauthorized")).retryable, false);
});

test("E13.3 exponential delay increases by attempt and remains capped", () => {
  const d1=computeRetryDelaySeconds(1),d2=computeRetryDelaySeconds(2),d3=computeRetryDelaySeconds(3);
  assert.ok(d1>=15&&d1<=18); assert.ok(d2>=30&&d2<=36); assert.ok(d3>=60&&d3<=72);
  assert.ok(computeRetryDelaySeconds(20,900)<=900);
});

test("E13.3 retry-after overrides backoff but is clamped to the configured ceiling", () => {
  assert.equal(computeRetryDelaySeconds(2,900,50),50);
  assert.equal(computeRetryDelaySeconds(2,900,2000),900);
  assert.equal(computeRetryDelaySeconds(2,900,0),1);
});


test("E13.3 worker applies classified failures, max-attempt ceilings, and bounded deliberation retries", async () => {
  const worker=await readFile(new URL("../src/autonomous-agents/worker.ts",import.meta.url),"utf8");
  assert.match(worker,/classifyRetryFailure\(error\)/);
  assert.match(worker,/terminal=!classification\.retryable\|\|attempt>=maxAttempts/);
  assert.match(worker,/computeRetryDelaySeconds\(attempt,900,classification\.retryAfterSeconds\)/);
  assert.match(worker,/DELIBERATION_INCOMPLETE/);
  assert.match(worker,/terminal=attempt>=maxAttempts/);
  assert.match(worker,/finalEventType=terminal\?"mission\.failed":"mission\.retry_scheduled"/);
  assert.match(worker,/finalEventType=terminal\?"mission\.failed":"mission\.deliberation_incomplete"/);
  assert.match(worker,/rpc\/record_afe_agent_mission_retry_transition_atomic/);\n  assert.match(worker,/ensureRetryTransitionEvent\(claim,\"mission.retry_transition_intent\"/);\n  assert.match(worker,/if\(!transition\?\.committed\)/);
});


test("E13.3 provider and Supabase calls have explicit timeout budgets and SDK retries are disabled", async () => {
  const providers=await readFile(new URL("../src/providers.ts",import.meta.url),"utf8");
  const worker=await readFile(new URL("../src/autonomous-agents/worker.ts",import.meta.url),"utf8");
  assert.match(providers,/PROVIDER_TIMEOUT_MS\s*=\s*Number\(process\.env\.PROVIDER_TIMEOUT_MS\s*\?\?\s*30_000\)/);
  assert.match(providers,/FALLBACK_TIMEOUT_MS\s*=\s*Number\(process\.env\.FALLBACK_TIMEOUT_MS\s*\?\?\s*25_000\)/);
  assert.match(providers,/timeout:\s*timeoutMs/);
  assert.match(providers,/maxRetries:\s*0/);
  assert.match(providers,/httpOptions:\s*\{\s*timeout:\s*effectiveTimeout/);
  assert.match(worker,/AbortSignal\.timeout\(20000\)/);
});
