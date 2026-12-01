import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MAX_PROVIDER_CHAIN_BUDGET_MS,
  MAX_PROVIDER_TIMEOUT_MS,
  MAX_PROVIDER_CALLS_PER_STEP,
  MIN_PROVIDER_TIMEOUT_MS,
  STEP_LEASE_SECONDS,
  STEP_LEASE_SAFETY_MARGIN_MS,
  normalizeProviderTimeout
} from "../src/execution-lease.js";

test("durable execution lease covers the worst provider fallback chain plus margin", () => {
  assert.equal(MAX_PROVIDER_CALLS_PER_STEP, 4);
  assert.equal(MAX_PROVIDER_CHAIN_BUDGET_MS, 240_000);
  assert.ok(STEP_LEASE_SECONDS * 1000 >= MAX_PROVIDER_CHAIN_BUDGET_MS + STEP_LEASE_SAFETY_MARGIN_MS);
});

test("provider timeout env values are finite and capped to the supported budget", () => {
  assert.equal(normalizeProviderTimeout(undefined, 30_000), 30_000);
  assert.equal(normalizeProviderTimeout("", 25_000), 25_000);
  assert.equal(normalizeProviderTimeout("invalid", 25_000), 25_000);
  assert.equal(normalizeProviderTimeout("999999", 25_000), MAX_PROVIDER_TIMEOUT_MS);
  assert.equal(normalizeProviderTimeout("1", 25_000), MIN_PROVIDER_TIMEOUT_MS);
  assert.equal(normalizeProviderTimeout("45000", 25_000), 45_000);
});

test("invalid or non-finite timeout overrides use the bounded fallback", () => {
  assert.equal(normalizeProviderTimeout("NaN", 32_000), 32_000);
  assert.equal(normalizeProviderTimeout("Infinity", 32_000), 32_000);
  assert.equal(normalizeProviderTimeout("-Infinity", 32_000), 32_000);
  assert.equal(normalizeProviderTimeout("not-a-number", Number.NaN), 30_000);
});

test("fallback timeout is also clamped when configuration is outside the supported range", () => {
  assert.equal(normalizeProviderTimeout(undefined, 5_000), MIN_PROVIDER_TIMEOUT_MS);
  assert.equal(normalizeProviderTimeout(undefined, 500_000), MAX_PROVIDER_TIMEOUT_MS);
  assert.equal(normalizeProviderTimeout("", Number.POSITIVE_INFINITY), 30_000);
});

test("server passes the bounded lease to the atomic step-claim RPC", () => {
  const server = readFileSync(fileURLToPath(new URL("../src/server.ts", import.meta.url)), "utf8");
  assert.match(server, /leaseSeconds:\s*STEP_LEASE_SECONDS/);
});
