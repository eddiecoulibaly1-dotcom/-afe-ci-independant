import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MAX_PROVIDER_CHAIN_BUDGET_MS,
  MIN_STEP_LEASE_SECONDS,
  MAX_STEP_LEASE_SECONDS,
  DEFAULT_STEP_LEASE_SECONDS,
  normalizeStepLeaseSeconds,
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

test("step lease inputs are finite and clamped to the database RPC contract", () => {
  assert.equal(MIN_STEP_LEASE_SECONDS, 30);
  assert.equal(MAX_STEP_LEASE_SECONDS, 300);
  assert.equal(DEFAULT_STEP_LEASE_SECONDS, 120);
  assert.equal(normalizeStepLeaseSeconds(undefined), 120);
  assert.equal(normalizeStepLeaseSeconds(Number.NaN), 120);
  assert.equal(normalizeStepLeaseSeconds(Number.POSITIVE_INFINITY), 120);
  assert.equal(normalizeStepLeaseSeconds(Number.NEGATIVE_INFINITY), 120);
  assert.equal(normalizeStepLeaseSeconds(5), 30);
  assert.equal(normalizeStepLeaseSeconds(300), 300);
  assert.equal(normalizeStepLeaseSeconds(900), 300);
  assert.equal(normalizeStepLeaseSeconds(90.6), 91);
  assert.equal(normalizeStepLeaseSeconds(undefined, Number.NaN), 120);
});

test("durable store normalizes lease seconds before calling the atomic claim RPC", () => {
  const store = readFileSync(fileURLToPath(new URL("../src/supabase-store.ts", import.meta.url)), "utf8");
  assert.match(store, /p_lease_seconds:normalizeStepLeaseSeconds\(input\.leaseSeconds\)/);
});

test("provider timeout env values are finite and capped to the supported budget", () => {
  assert.equal(normalizeProviderTimeout(undefined, 30_000), 30_000);
  assert.equal(normalizeProviderTimeout("", 25_000), 25_000);
  assert.equal(normalizeProviderTimeout("invalid", 25_000), 25_000);
  assert.equal(normalizeProviderTimeout("999999", 25_000), MAX_PROVIDER_TIMEOUT_MS);
  assert.equal(normalizeProviderTimeout("1", 25_000), MIN_PROVIDER_TIMEOUT_MS);
  assert.equal(normalizeProviderTimeout("45000", 25_000), 45_000);
});

test("server passes the bounded lease to the atomic step-claim RPC", () => {
  const server = readFileSync(fileURLToPath(new URL("../src/server.ts", import.meta.url)), "utf8");
  assert.match(server, /leaseSeconds:\s*STEP_LEASE_SECONDS/);
});
