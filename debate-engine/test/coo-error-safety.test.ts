import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  classifyCooFailure,
  makeCooSafeHttpError,
  safeCooFailureMessage,
  toSafeCooHttpError
} from "../src/coo-error-safety.js";

const platformUrl = new URL("../src/coo-platform.ts", import.meta.url);

test("COO failure classification uses bounded codes without preserving provider text", () => {
  assert.equal(classifyCooFailure(new Error("429 rate limit from provider secret=sk-live-example")), "RATE_LIMITED");
  assert.equal(classifyCooFailure(new Error("ETIMEDOUT while calling upstream")), "TIMEOUT");
  assert.equal(classifyCooFailure(new Error("Supabase 503: private database detail")), "REMOTE_SERVER_ERROR");
  assert.equal(classifyCooFailure(new Error("unexpected orchestration exception")), "COO_ORCHESTRATION_FAILED");
});

test("COO failure messages are fixed safe text and never echo the original exception", () => {
  const secretBearing = new Error("provider response contains bearer token and private SQL");
  const message = safeCooFailureMessage(classifyCooFailure(secretBearing));
  assert.equal(message.includes("bearer token"), false);
  assert.equal(message.includes("private SQL"), false);
  assert.equal(safeCooFailureMessage("UNREGISTERED_PROVIDER_CODE"), "La requête COO n’a pas abouti. Consultez les diagnostics sécurisés.");
});

test("COO HTTP boundary preserves only explicitly marked local validation errors", () => {
  const local = toSafeCooHttpError(makeCooSafeHttpError("JSON invalide.", 400));
  assert.deepEqual(local, { status: 400, message: "JSON invalide.", code: "COO_VALIDATION_ERROR" });
  const operational = toSafeCooHttpError(makeCooSafeHttpError("L’orchestration a échoué.", 502));
  assert.deepEqual(operational, { status: 502, message: "L’orchestration a échoué.", code: "COO_OPERATIONAL_ERROR" });
  const upstream = toSafeCooHttpError(Object.assign(new Error("Supabase 500: private schema, token=secret"), { status: 500 }));
  assert.equal(upstream.status, 500);
  assert.equal(upstream.message.includes("private schema"), false);
  assert.equal(upstream.message.includes("secret"), false);
});

test("orchestration persistence, audit and worker HTTP boundaries use safe failure diagnostics", async () => {
  const source = await readFile(platformUrl, "utf8");
  assert.match(source, /error_message: safeMessage/);
  assert.match(source, /failureCode/);
  assert.doesNotMatch(source, /error_message:\s*\(error instanceof Error/);
  assert.doesNotMatch(source, /error:\s*\(error instanceof Error/);
  assert.match(source, /toSafeCooHttpError\(error\)/);
  assert.match(source, /makeCooSafeHttpError\(safeMessage, 502\)/);
});
