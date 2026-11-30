import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cooWorkerMode } from "../src/coo-platform.js";

const server = readFileSync(fileURLToPath(new URL("../src/server.ts", import.meta.url)), "utf8");
const previousEnvironment = process.env.VERCEL_ENV;

test("E13.69: Vercel Preview worker mode is manual because Preview crons are not invoked", () => {
  process.env.VERCEL_ENV = "preview";
  assert.equal(cooWorkerMode(), "manual_preview");
});

test("E13.69: Production worker mode is scheduled and local mode is manual", () => {
  process.env.VERCEL_ENV = "production";
  assert.equal(cooWorkerMode(), "cron");
  delete process.env.VERCEL_ENV;
  assert.equal(cooWorkerMode(), "manual");
});

test.after(() => {
  if (previousEnvironment === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = previousEnvironment;
});

test("E13.69: COO readiness and health expose worker scheduling mode", () => {
  assert.match(server, /cooRpc:"ready",workerMode:cooWorkerMode\(\)/);
  assert.match(server, /cooRpc:"not_ready",workerMode:cooWorkerMode\(\)/);
  assert.match(server, /workerMode:cooWorkerMode\(\),workerExecutionAllowed:cooWorkerExecutionAllowed\(\),worker:workerConfigured\?/);
  assert.match(server, /worker:workerConfigured\?"configured":"missing_configuration",workerMode:cooWorkerMode\(\),workerExecutionAllowed:cooWorkerExecutionAllowed\(\),workerConfigured/);
});
