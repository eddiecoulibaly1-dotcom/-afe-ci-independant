import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { safeCooWorkerFailure } from "../src/autonomous-agents/worker-error-safety.js";

const workerUrl = new URL("../src/autonomous-agents/worker.ts", import.meta.url);

test("worker failures map to fixed bounded messages", () => {
  assert.equal(safeCooWorkerFailure("RATE_LIMITED").message, "Le service distant limite temporairement les requêtes du worker.");
  assert.equal(safeCooWorkerFailure("REQUEST_TIMEOUT").code, "REQUEST_TIMEOUT");
  assert.equal(safeCooWorkerFailure("REMOTE_SERVER_ERROR").message.includes("private SQL"), false);
  assert.equal(safeCooWorkerFailure("SECRET=private SQL").code, "UNCLASSIFIED_TRANSIENT");
});

test("worker never persists or returns raw upstream exception text", async () => {
  const source = await readFile(workerUrl, "utf8");
  assert.match(source, /failure_message:safeFailure\.message/);
  assert.match(source, /error:safeFailure\.message/);
  assert.match(source, /error_message:extra\.errorCode \? safeCooWorkerFailure\(extra\.errorCode\)\.message : null/);
  const failureBlock = source.slice(source.indexOf("async function recordFailure"), source.indexOf("async function recordIncompleteDeliberation"));
  assert.doesNotMatch(failureBlock, /failure_message:message/);
  assert.doesNotMatch(source, /payload:\{attempt,maxAttempts,error:message/);
  assert.doesNotMatch(source, /error:error instanceof Error\?error\.message/);
  assert.doesNotMatch(source, /t\.slice\(0,300\)/);
  assert.match(source, /Supabase HTTP "\+response\.status/);
});
