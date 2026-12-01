import test from "node:test";
import assert from "node:assert/strict";
import { buildCooRuntimeEvent, createCooRuntimeContext, logCooRuntimeEvent } from "../src/coo-observability.js";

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

test("structured runtime events allow bounded operational fields only", () => {
  const context = createCooRuntimeContext({ requestId: "correlation-123456", workspaceId: "workspace-12345678" });
  const event = buildCooRuntimeEvent("coo.request.finished", context, {
    method: "POST", resource: "execute-next", statusCode: 503, durationMs: 42,
    outcome: "blocked", errorCode: "PREVIEW_ISOLATION_REQUIRED",
    authorization: "Bearer SECRET", token: "SECRET", message: "private detail",
    prompt: "sensitive prompt", arbitrary: { nested: true }
  });
  assert.equal(event.correlationId, context.correlationId);
  assert.equal(event.workspaceId, context.workspaceId);
  assert.equal(event.statusCode, 503);
  assert.equal(event.durationMs, 42);
  assert.equal(event.outcome, "blocked");
  assert.equal("authorization" in event, false);
  assert.equal("token" in event, false);
  assert.equal("message" in event, false);
  assert.equal("prompt" in event, false);
  assert.equal("arbitrary" in event, false);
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
