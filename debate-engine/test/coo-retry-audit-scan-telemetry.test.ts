import test from "node:test";
import assert from "node:assert/strict";
import { summarizeRetryAuditGapFindings } from "../src/autonomous-agents/retry-audit-scan-telemetry.js";

test("E14.32: empty retry audit findings produce zeroed telemetry", () => {
  assert.deepEqual(summarizeRetryAuditGapFindings([]), {
    count: 0,
    missingMissionCount: 0,
    divergedCount: 0,
  });
});

test("E14.32: retry audit telemetry counts total, missing and diverged findings independently", () => {
  const findings = [
    { observedStatus: "missing", state: "diverged" },
    { observedStatus: "missing", state: "committed" },
    { observedStatus: "queued", state: "diverged" },
    { observedStatus: "failed", state: "committed" },
  ];
  assert.deepEqual(summarizeRetryAuditGapFindings(findings), {
    count: 4,
    missingMissionCount: 2,
    divergedCount: 2,
  });
});

test("E14.32: telemetry summary is minimised and does not mutate finding data", () => {
  const findings = [{
    transitionId: "sensitive-transition",
    missionId: "sensitive-mission",
    workspaceId: "sensitive-workspace",
    failureCode: "SENSITIVE_FAILURE",
    plannedRunAfter: "2026-11-30T15:00:00.000Z",
    observedStatus: "missing",
    state: "diverged",
  }] as any[];
  const before = JSON.stringify(findings);
  const summary = summarizeRetryAuditGapFindings(findings);
  assert.deepEqual(summary, { count: 1, missingMissionCount: 1, divergedCount: 1 });
  assert.equal(JSON.stringify(findings), before);
  for (const secret of ["sensitive-transition", "sensitive-mission", "sensitive-workspace", "SENSITIVE_FAILURE"]) {
    assert.equal(JSON.stringify(summary).includes(secret), false);
  }
});
