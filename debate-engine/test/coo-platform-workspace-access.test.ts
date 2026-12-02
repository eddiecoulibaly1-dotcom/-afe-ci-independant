import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { canPerformIndependentCooReview, canUseIndependentCooReviewerAgent, resolveCooWorkspaceRole } from "../src/coo-permissions.js";
import { validateExpectedCooTaskIds } from "../src/coo-idempotency.js";

const platform = readFileSync(fileURLToPath(new URL("../src/coo-platform.ts", import.meta.url)), "utf8");

test("COO platform access derives owner exclusively from the workspace owner ID", () => {
  assert.match(platform, /resolveCooWorkspaceRole\(ws\[0\]\.owner_id,\s*userId,\s*members\[0\]\?\.role\)/);
  assert.doesNotMatch(platform, /members\[0\]\?\.role as Role/);
});

test("forged membership owner role is rejected by the COO platform policy", () => {
  assert.equal(resolveCooWorkspaceRole("real-owner", "member", "owner"), null);
  assert.equal(resolveCooWorkspaceRole("real-owner", "real-owner", "viewer"), "owner");
});

test("COO reviewer agent must be distinct from the mission agent and every task executor", () => {
  assert.equal(canUseIndependentCooReviewerAgent("reviewer-agent", "mission-agent", ["task-agent", null]), true);
  assert.equal(canUseIndependentCooReviewerAgent("mission-agent", "mission-agent", ["task-agent"]), false);
  assert.equal(canUseIndependentCooReviewerAgent("task-agent", "mission-agent", ["other-agent", "task-agent"]), false);
  assert.equal(canUseIndependentCooReviewerAgent("reviewer-agent", null, []), false);
  assert.equal(canUseIndependentCooReviewerAgent(" ", "mission-agent", []), false);
  const compact = platform.replace(/\\s+/g, "");
  assert.ok(compact.includes("select=id,status,assigned_user_id,assigned_agent_id"));
  assert.ok(compact.includes("canUseIndependentCooReviewerAgent(independentReviewerAgentId,mission.agent_id,taskExecutorAgentIds)"));
});

test("COO closure reviewer must be independent from author, operational owner, executors and prior decision maker", () => {
  const subject = {
    missionAuthorId: "mission-author",
    operationalOwnerId: "operational-owner",
    taskExecutorId: "task-executor",
    finalDecisionMakerId: "prior-decision-maker"
  };
  assert.equal(canPerformIndependentCooReview("owner", "independent-reviewer", subject), true);
  for (const conflicted of ["mission-author", "operational-owner", "task-executor", "prior-decision-maker"]) {
    assert.equal(canPerformIndependentCooReview("owner", conflicted, subject), false);
  }
  assert.equal(canPerformIndependentCooReview("owner", "reviewer", { missionAuthorId: null }), false);
  assert.equal(canPerformIndependentCooReview("viewer", "reviewer", subject), false);
});

test("COO closure requires a non-empty, unique list of expected task IDs", () => {
  assert.deepEqual(validateExpectedCooTaskIds([{ id: "task-1" }, { id: "task-2" }]), ["task-1", "task-2"]);
  assert.throws(() => validateExpectedCooTaskIds([]));
  assert.throws(() => validateExpectedCooTaskIds(null));
  assert.throws(() => validateExpectedCooTaskIds([{ id: "task-1" }, { id: "task-1" }]));
  assert.throws(() => validateExpectedCooTaskIds([{ id: "  " }]));
  assert.throws(() => validateExpectedCooTaskIds([{ id: 7 }]));
  assert.match(platform, /validateExpectedCooTaskIds\(expected\)/);
});

test("COO closure route requires an advisory independent review and a distinct reviewer agent", () => {
  const compact = platform.replace(/\s+/g, "");
  assert.ok(compact.includes("canPerformIndependentCooReview(access.role,user.id,{"));
  assert.ok(compact.includes("select=id,status,assigned_user_id,assigned_agent_id"));
  assert.ok(compact.includes("independentReview?.closureEligible!==false"));
  assert.ok(compact.includes("canUseIndependentCooReviewerAgent(independentReviewerAgentId,mission.agent_id,taskExecutorAgentIds)"));
});

test("COO persistence failures never include raw PostgREST response bodies", () => {
  assert.match(platform, /COO_PERSISTENCE_FAILED/);
  assert.equal(platform.includes('new Error("Supabase " + r.status + ": " + raw.slice(0, 350))'), false);
  assert.match(platform, /response\.status !== 400/);
  assert.doesNotMatch(platform, /message\.slice\(0, 260\)/);
});
