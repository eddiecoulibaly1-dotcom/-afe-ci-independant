import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { detectScheduledCooRetries } from "../src/coo-retry-alerts.js";

const NOW = Date.parse("2026-11-30T14:00:00Z");
const at = (minutesAhead: number) => new Date(NOW + minutesAhead * 60_000).toISOString();

test("future queued retry is classified with attempt, failure code and time", () => {
  const r = detectScheduledCooRetries([{ id: "m1", title: "Retry", status: "queued", attempt_count: 1, max_attempts: 3, failure_code: "MODEL_TIMEOUT", run_after: at(20) }], NOW);
  assert.equal(r.length, 1);
  assert.equal(r[0].attempt, 1);
  assert.equal(r[0].maxAttempts, 3);
  assert.equal(r[0].failureCode, "MODEL_TIMEOUT");
  assert.equal(r[0].minutesUntil, 20);
});

test("retry due now or in the past is not a scheduled-retry alert", () => {
  assert.deepEqual(detectScheduledCooRetries([{ id: "m1", status: "queued", attempt_count: 1, max_attempts: 3, failure_code: "X", run_after: at(0) }], NOW), []);
  assert.deepEqual(detectScheduledCooRetries([{ id: "m2", status: "queued", attempt_count: 1, max_attempts: 3, failure_code: "X", run_after: at(-10) }], NOW), []);
});

test("retries at or beyond max attempts are excluded", () => {
  assert.deepEqual(detectScheduledCooRetries([{ id: "m1", status: "queued", attempt_count: 3, max_attempts: 3, failure_code: "X", run_after: at(10) }], NOW), []);
});

test("missing failure code or attempt count is excluded", () => {
  assert.deepEqual(detectScheduledCooRetries([{ id: "m1", status: "queued", attempt_count: 1, max_attempts: 3, run_after: at(10) }], NOW), []);
  assert.deepEqual(detectScheduledCooRetries([{ id: "m2", status: "queued", max_attempts: 3, failure_code: "X", run_after: at(10) }], NOW), []);
});

test("only queued missions are considered scheduled retries", () => {
  assert.deepEqual(detectScheduledCooRetries([{ id: "m1", status: "running", attempt_count: 1, max_attempts: 3, failure_code: "X", run_after: at(10) }], NOW), []);
  assert.deepEqual(detectScheduledCooRetries([{ id: "m2", status: "failed", attempt_count: 1, max_attempts: 3, failure_code: "X", run_after: at(10) }], NOW), []);
});

test("invalid run_after timestamp is ignored", () => {
  assert.deepEqual(detectScheduledCooRetries([{ id: "m1", status: "queued", attempt_count: 1, max_attempts: 3, failure_code: "X", run_after: "bad" }], NOW), []);
});

test("scheduled retry list is sorted deterministically", () => {
  const r = detectScheduledCooRetries([
    { id: "m2", status: "queued", attempt_count: 1, max_attempts: 3, failure_code: "X", run_after: at(10) },
    { id: "m1", status: "queued", attempt_count: 1, max_attempts: 3, failure_code: "Y", run_after: at(15) }
  ], NOW);
  assert.deepEqual(r.map(x => x.missionId), ["m1", "m2"]);
});

test("retry alert is integrated into workspace alert lifecycle", async () => {
  const source = await readFile(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(source, /detectScheduledCooRetries\(missions,\s*now\)/);
  assert.match(source, /type:\s*"mission_retry_scheduled"/);
  assert.match(source, /alert\.alert_type\s*===\s*"mission_retry_scheduled"/);
  assert.match(source, /condition_cleared_pending_verification/);
  assert.match(source, /found\\[0\\]\\.severity !== alert\\.severity/);
});
