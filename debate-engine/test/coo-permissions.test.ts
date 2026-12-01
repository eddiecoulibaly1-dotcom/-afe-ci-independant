import test from "node:test";
import assert from "node:assert/strict";
import { cooReportCapabilities, resolveCooWorkspaceRole, cooGovernanceCapabilities, canPerformIndependentCooReview, type CooWorkspaceRole } from "../src/coo-permissions.js";

test("E14.51: COO report role matrix is least-privilege and workspace-scoped", () => {
  assert.deepEqual(cooReportCapabilities("owner"), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("admin"), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("editor", true), { readReports: true, generateReports: true });
  assert.deepEqual(cooReportCapabilities("editor", false), { readReports: true, generateReports: false });
  assert.deepEqual(cooReportCapabilities("viewer", true), { readReports: true, generateReports: false });
  assert.deepEqual(cooReportCapabilities(null, true), { readReports: false, generateReports: false });
  for (const malformedRole of ["superadmin", "OWNER", "", "viewer-like"]) {
    assert.deepEqual(cooReportCapabilities(malformedRole as Parameters<typeof cooReportCapabilities>[0], true), { readReports: false, generateReports: false });
  }
});

test("E14.53: workspace role resolution grants owner precedence and rejects unknown member roles", () => {
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "workspace-owner", "viewer"), "owner");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "admin"), "admin");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "owner"), null, "member-row owner must not elevate a non-owner");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "workspace-owner", "viewer"), "owner", "workspace owner role is authoritative");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "editor"), "editor");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "viewer"), "viewer");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "outsider", null), null);
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "outsider", "superadmin"), null);
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "outsider", "OWNER"), null);
  assert.equal(resolveCooWorkspaceRole(null, "outsider", ""), null);
});

test("E14.55: governance capability matrix follows least privilege", () => {
  const owner = cooGovernanceCapabilities("owner");
  assert.ok(Object.values(owner).every(Boolean), "owner retains all explicit governance capabilities");
  const admin = cooGovernanceCapabilities("admin");
  assert.deepEqual(admin, {
    manageCooSettings: false,
    manageMembers: true,
    manageAgents: true,
    manageWorkspaceRoles: false,
    manageCooMaturity: true,
    manageDecisionPacks: true,
    approveAgentActions: false,
    requestMissionRevision: false,
    acceptMissionClosure: false,
    approveFinalDecision: false,
    approveDependency: false,
    acceptDeliverable: false,
    executeWorker: false,
    recoverExpiredLeases: false,
    completeArchive: false,
    independentReview: true,
  });
  const editor = cooGovernanceCapabilities("editor");
  assert.deepEqual(editor, {
    manageCooSettings: false,
    manageMembers: false,
    manageAgents: false,
    manageWorkspaceRoles: false,
    manageCooMaturity: true,
    manageDecisionPacks: true,
    approveAgentActions: false,
    requestMissionRevision: false,
    acceptMissionClosure: false,
    approveFinalDecision: false,
    approveDependency: false,
    acceptDeliverable: false,
    executeWorker: false,
    recoverExpiredLeases: false,
    completeArchive: false,
    independentReview: true,
  });
  assert.ok(Object.values(cooGovernanceCapabilities("viewer")).every(value => !value));
  assert.ok(Object.values(cooGovernanceCapabilities(null)).every(value => !value));
  for (const malformed of ["OWNER", "superadmin", "", "viewer-like"]) {
    assert.ok(Object.values(cooGovernanceCapabilities(malformed as CooWorkspaceRole)).every(value => !value));
  }
});

test("E14.55: independent review requires a distinct authorized reviewer and known mission author", () => {
  const subject = {
    missionAuthorId: "author-1",
    operationalOwnerId: "owner-1",
    taskExecutorId: "executor-1",
    finalDecisionMakerId: "dg-1",
  };
  assert.equal(canPerformIndependentCooReview("editor", "reviewer-1", subject), true);
  assert.equal(canPerformIndependentCooReview("owner", "author-1", subject), false);
  assert.equal(canPerformIndependentCooReview("admin", "owner-1", subject), false);
  assert.equal(canPerformIndependentCooReview("editor", "executor-1", subject), false);
  assert.equal(canPerformIndependentCooReview("owner", "dg-1", subject), false);
  assert.equal(canPerformIndependentCooReview("editor", "reviewer-1", { ...subject, missionAuthorId: null }), false);
  assert.equal(canPerformIndependentCooReview("editor", " ", subject), false);
  assert.equal(canPerformIndependentCooReview("viewer", "reviewer-1", subject), false);
  assert.equal(canPerformIndependentCooReview(null, "reviewer-1", subject), false);
});

test("E14.57: custom workspace-role administration is owner-only", () => {
  assert.equal(cooGovernanceCapabilities("owner").manageWorkspaceRoles, true);
  for (const role of ["admin", "editor", "viewer", null]) {
    assert.equal(cooGovernanceCapabilities(role as CooWorkspaceRole).manageWorkspaceRoles, false);
  }
});


test("E14.58: agent-action approval is reserved for the workspace Owner", () => {
  assert.equal(cooGovernanceCapabilities("owner").approveAgentActions, true);
  for (const role of ["admin", "editor", "viewer", null]) {
    assert.equal(cooGovernanceCapabilities(role as CooWorkspaceRole).approveAgentActions, false);
  }
});


test("E14.59: maturity and decision-pack editing capabilities are Editor+, final decisions remain Owner-only", () => {
  for (const role of ["owner", "admin", "editor"] as const) {
    assert.equal(cooGovernanceCapabilities(role).manageCooMaturity, true);
    assert.equal(cooGovernanceCapabilities(role).manageDecisionPacks, true);
  }
  for (const role of ["viewer", null] as const) {
    assert.equal(cooGovernanceCapabilities(role).manageCooMaturity, false);
    assert.equal(cooGovernanceCapabilities(role).manageDecisionPacks, false);
  }
  assert.equal(cooGovernanceCapabilities("owner").approveFinalDecision, true);
  assert.equal(cooGovernanceCapabilities("admin").approveFinalDecision, false);
  assert.equal(cooGovernanceCapabilities("editor").approveFinalDecision, false);
});
