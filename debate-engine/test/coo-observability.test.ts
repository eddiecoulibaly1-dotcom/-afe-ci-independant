import test from "node:test";
import assert from "node:assert/strict";
import { buildCooRuntimeEvent, createCooRuntimeContext, logCooRuntimeEvent, safeCooFailureCode, safeCooFailureMessage } from "../src/coo-observability.js";

test("uses a valid request correlation ID and keeps workspace context", () => {
  const context = createCooRuntimeContext({ requestId: "request-20261201-abc123", workspaceId: "workspace-12345678", startedAt: 1000 });
  assert.equal(context.correlationId, "request-20261201-abc123");
  assert.equal(context.workspaceId, "workspace-12345678");
  assert.equal(context.startedAt, 1000);
});

test("rejects malformed correlation IDs and generates a UUID", () => {
  const context = createCooRuntimeContext({ requestId: "bad id" });
  assert.match(context.correlationId, /^[0-9a-f-]{36}$/i);
});

test("uses the first valid correlation header value and drops invalid workspace and future timestamp", () => {
  const before = Date.now();
  const context = createCooRuntimeContext({
    requestId: ["correlation-first-123", "correlation-second-123"],
    workspaceId: "bad workspace",
    startedAt: before + 120_000
  });
  const after = Date.now();
  assert.equal(context.correlationId, "correlation-first-123");
  assert.equal("workspaceId" in context, false);
  assert.ok(context.startedAt >= before && context.startedAt <= after);
});

test("rejects non-numeric, fractional, negative and future start timestamps", () => {
  const invalidValues: unknown[] = [null, "1000", true, Number.NaN, Number.POSITIVE_INFINITY, -1, 1000.5, Date.now() + 1];
  for (const value of invalidValues) {
    const before = Date.now();
    const context = createCooRuntimeContext({ startedAt: value as number });
    const after = Date.now();
    assert.ok(context.startedAt >= before && context.startedAt <= after, `invalid timestamp ${String(value)} must use server time`);
  }
});

test("rejects identifiers with boundary whitespace instead of silently normalizing them", () => {
  const context = createCooRuntimeContext({
    requestId: " correlation-123456 ",
    workspaceId: " workspace-12345678 "
  });
  assert.match(context.correlationId, /^[0-9a-f-]{36}$/i);
  assert.equal("workspaceId" in context, false);
  const event = buildCooRuntimeEvent("coo.http.request.finished", createCooRuntimeContext({ requestId: "correlation-123456" }), {
    missionId: " mission-12345678 "
  });
  assert.equal("missionId" in event, false);
});

test("structured runtime events allow bounded operational fields only", () => {
  const context = createCooRuntimeContext({ requestId: "correlation-123456", workspaceId: "workspace-12345678" });
  const event = buildCooRuntimeEvent("coo.http.request.finished", context, {
    method: "POST", resource: "execute-next", statusCode: 503, durationMs: 42,
    outcome: "blocked", errorCode: "PREVIEW_DB_ISOLATION_REQUIRED",
    authorization: "Bearer SECRET", token: "SECRET", message: "private detail",
    prompt: "sensitive prompt", arbitrary: { nested: true }
  });
  assert.equal(event.correlationId, context.correlationId);
  assert.equal(event.workspaceId, context.workspaceId);
  assert.equal(event.statusCode, 503);
  assert.equal(event.durationMs, 42);
  assert.equal(event.outcome, "blocked");
  assert.equal(event.errorCode, "PREVIEW_DB_ISOLATION_REQUIRED");
  assert.equal("authorization" in event, false);
  assert.equal("token" in event, false);
  assert.equal("message" in event, false);
  assert.equal("prompt" in event, false);
  assert.equal("arbitrary" in event, false);
  assert.equal(JSON.stringify(event).includes("SECRET"), false);
});

test("rejects unsafe field values, invalid counters and unregistered events", () => {
  const context = createCooRuntimeContext({ requestId: "correlation-123456" });
  const event = buildCooRuntimeEvent("coo.http.request.finished\nBearer SECRET", context, {
    method: "Bearer SECRET", resource: "workspace-secret-token", operation: "api-key=abc",
    outcome: "password=secret", statusCode: 999, durationMs: -1,
    errorCode: "provider-key=secret", workerMode: "secret-mode",
    workerExecutionAllowed: "true", runId: "SECRET token value",
    missionId: "mission-12345678", processed: 1.5, attempt: -1, paused: false
  });
  assert.equal(event.event, "invalid_event");
  assert.equal(event.missionId, "mission-12345678");
  assert.equal(event.paused, false);
  for (const key of ["method", "resource", "operation", "outcome", "statusCode", "durationMs", "errorCode", "workerMode", "workerExecutionAllowed", "runId", "processed", "attempt"]) {
    assert.equal(key in event, false, `unsafe ${key} must be omitted`);
  }
  assert.equal(JSON.stringify(event).includes("SECRET"), false);
});

test("logger writes one JSON record through the selected level", () => {
  const context = createCooRuntimeContext({ requestId: "correlation-123456" });
  const seen: string[] = [];
  const sink = { info: (line: string) => seen.push(line), warn: (line: string) => seen.push("WARN " + line), error: (line: string) => seen.push("ERROR " + line) };
  const event = logCooRuntimeEvent("coo.worker.tick.completed", context, { outcome: "success", processed: 2 }, "info", sink);
  assert.equal(seen.length, 1);
  assert.deepEqual(JSON.parse(seen[0]), event);
  assert.equal(event.processed, 2);
});


test("task result events preserve safe run, mission, task and agent correlation", () => {
  const context = createCooRuntimeContext({ requestId: "request-correlation-123" });
  const event = buildCooRuntimeEvent("coo.worker.task.result", context, {
    runId: "run-12345678",
    missionId: "mission-12345678",
    taskId: "task-12345678",
    agentId: "agent-12345678",
    attempt: 2,
    retryCount: 1,
    taskCount: 3,
    outcome: "blocked",
    deliverable: "must not be logged"
  });
  assert.equal(event.runId, "run-12345678");
  assert.equal(event.missionId, "mission-12345678");
  assert.equal(event.taskId, "task-12345678");
  assert.equal(event.agentId, "agent-12345678");
  assert.equal(event.attempt, 2);
  assert.equal(event.retryCount, 1);
  assert.equal(event.taskCount, 3);
  assert.equal(event.outcome, "blocked");
  assert.equal("deliverable" in event, false);
});


test("worker awaiting COO validation is logged as a distinct safe outcome", () => {
  const context = createCooRuntimeContext({ requestId: "correlation-awaiting-123" });
  const event = buildCooRuntimeEvent("coo.worker.tick.completed", context, {
    claimed: true,
    completed: false,
    paused: false,
    awaitingCooValidation: true,
    outcome: "awaiting_validation"
  });
  assert.equal(event.awaitingCooValidation, true);
  assert.equal(event.outcome, "awaiting_validation");
});


test("worker failure messages expose only allowlisted classification codes", () => {
  assert.equal(safeCooFailureMessage("RATE_LIMITED"), "Worker execution failed (RATE_LIMITED).");
  const unsafe = safeCooFailureMessage("Bearer SECRET_PROVIDER_KEY");
  assert.equal(unsafe, "Worker execution failed (COO_REQUEST_FAILED).");
  assert.equal(unsafe.includes("SECRET_PROVIDER_KEY"), false);
});


test("worker failure codes are normalized before persistence or response use", () => {
  assert.equal(safeCooFailureCode("RATE_LIMITED"), "RATE_LIMITED");
  assert.equal(safeCooFailureCode("REMOTE_SERVER_ERROR"), "REMOTE_SERVER_ERROR");
  assert.equal(safeCooFailureCode("Bearer SECRET_PROVIDER_KEY"), "COO_REQUEST_FAILED");
  assert.equal(safeCooFailureCode({ code: "SUPABASE_KEY=secret" }), "COO_REQUEST_FAILED");
});
