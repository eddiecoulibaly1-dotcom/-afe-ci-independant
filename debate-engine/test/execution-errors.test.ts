import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  classifyDebateFailure,
  normalizeDebateFailureCode,
  safeDebateFailureMessage,
  safeDebatePersistenceFailureMessage,
  safeAuthProxyFailure
} from "../src/execution-errors.js";

const serverUrl = new URL("../src/server.ts", import.meta.url);
const storeUrl = new URL("../src/supabase-store.ts", import.meta.url);

test("Debate Engine classifies provider, persistence and transient failures", () => {
  assert.equal(classifyDebateFailure(new Error("DEBATE_PROVIDER_CHAIN_FAILED: key=secret")), "AI_PROVIDER_UNAVAILABLE");
  assert.equal(classifyDebateFailure(new Error("Supabase 503: private response body")), "PERSISTENCE_ERROR");
  assert.equal(classifyDebateFailure(new Error("ETIMEDOUT from provider")), "TRANSIENT_AGENT_ERROR");
  assert.equal(classifyDebateFailure(new Error("unexpected agent exception")), "AGENT_STEP_FAILED");
});

test("unknown failure codes fail closed to a bounded generic code", () => {
  assert.equal(normalizeDebateFailureCode("PROVIDER_SECRET_LEAK"), "AGENT_STEP_FAILED");
  assert.equal(safeDebateFailureMessage("PROVIDER_SECRET_LEAK"), "The agent step failed; inspect redacted diagnostics.");
});

test("safe step messages never echo raw provider or database responses", () => {
  for (const code of ["TRANSIENT_AGENT_ERROR", "AI_PROVIDER_UNAVAILABLE", "PERSISTENCE_ERROR", "AGENT_STEP_FAILED"]) {
    const safe = safeDebateFailureMessage(code);
    assert.equal(safe.includes("private-token"), false);
    assert.equal(safe.includes("select secret"), false);
  }
  assert.equal(safeDebatePersistenceFailureMessage(503), "Supabase persistence request failed (HTTP 503).");
  assert.equal(safeDebatePersistenceFailureMessage("not-a-status"), "Supabase persistence request failed (HTTP 500).");
});

test("server and durable store persist and log only bounded error diagnostics", async () => {
  const [server, store] = await Promise.all([
    readFile(serverUrl, "utf8"),
    readFile(storeUrl, "utf8")
  ]);
  assert.match(server, /failDebateExecutionStep\(claimed\.id,claimed\.claim_token!,failureCode,safeDebateFailureMessage\(failureCode\)\)/);
  assert.match(server, /console\.error\("\[afe-ci-debate-engine\] request failed",\{failureCode\}\)/);
  assert.doesNotMatch(server, /console\.error\("\[afe-ci-debate-engine\] request failed",e\)/);
  assert.match(store, /safeDebatePersistenceFailureMessage\(response\.status\)/);
  assert.match(store, /p_error_message:safeDebateFailureMessage\(safeCode\)/);
  assert.doesNotMatch(store, /Supabase \$\{response\.status\}: \$\{text\}/);
});

test("Auth proxy maps upstream failures to fixed client-safe codes and messages", () => {
  assert.deepEqual(safeAuthProxyFailure(401), { code: "AUTH_CREDENTIALS_REJECTED", message: "Identifiants invalides ou demande d’authentification refusée." });
  assert.equal(safeAuthProxyFailure(403).code, "AUTH_ACCESS_DENIED");
  assert.equal(safeAuthProxyFailure(429).code, "AUTH_RATE_LIMITED");
  assert.equal(safeAuthProxyFailure(503).code, "AUTH_UPSTREAM_UNAVAILABLE");
  assert.equal(safeAuthProxyFailure("invalid").code, "AUTH_UPSTREAM_UNAVAILABLE");
});

test("Auth proxy never forwards a non-success Supabase response body", async () => {
  const server = await readFile(serverUrl, "utf8");
  assert.match(server, /if\(!upstream\.ok\)\{const safeFailure=safeAuthProxyFailure\(upstream\.status\);send\(res,upstream\.status,\{error:safeFailure\.message,code:safeFailure\.code\}\);return;\}/);
  assert.match(server, /send\(res,upstream\.status,result\)/);
  assert.match(server, /safeAuthProxyFailure\(502\)/);
});
