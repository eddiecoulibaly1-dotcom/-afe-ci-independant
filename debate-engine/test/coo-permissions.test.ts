[object Object]
test("E14.55: governance capability matrix follows least privilege", () => {
  const owner = cooGovernanceCapabilities("owner");
  assert.ok(Object.values(owner).every(Boolean), "owner retains all explicit governance capabilities");
  const admin = cooGovernanceCapabilities("admin");
  assert.deepEqual(admin, {
    manageCooSettings: false,
    manageMembers: true,
    manageAgents: true,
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
