export type CooWorkspaceRole = "owner" | "admin" | "editor" | "viewer";

export type CooReportCapabilities = {
  readReports: boolean;
  generateReports: boolean;
};

export function cooReportCapabilities(role: CooWorkspaceRole | null, designatedCoo = false): CooReportCapabilities {
  const recognizedRole = role === "owner" || role === "admin" || role === "editor" || role === "viewer";
  return {
    readReports: recognizedRole,
    generateReports: recognizedRole && (role === "owner" || role === "admin" || (role === "editor" && designatedCoo)),
  };
}
export function resolveCooWorkspaceRole(ownerId: string | null | undefined, userId: string, membershipRole: unknown): CooWorkspaceRole | null {
  if (ownerId && ownerId === userId) return "owner";
  return membershipRole === "admin" || membershipRole === "editor" || membershipRole === "viewer"
    ? membershipRole
    : null;
}

export type CooGovernanceCapabilities = {
  manageCooSettings: boolean;
  manageMembers: boolean;
  manageAgents: boolean;
  manageWorkspaceRoles: boolean;
  manageCooMaturity: boolean;
  manageDecisionPacks: boolean;
  approveAgentActions: boolean;
  requestMissionRevision: boolean;
  acceptMissionClosure: boolean;
  approveFinalDecision: boolean;
  approveDependency: boolean;
  acceptDeliverable: boolean;
  executeWorker: boolean;
  recoverExpiredLeases: boolean;
  completeArchive: boolean;
  independentReview: boolean;
};

export function cooGovernanceCapabilities(role: CooWorkspaceRole | null): CooGovernanceCapabilities {
  const owner = role === "owner";
  const admin = role === "admin";
  const reviewer = owner || admin || role === "editor";
  return {
    manageCooSettings: owner,
    manageMembers: owner || admin,
    manageAgents: owner || admin,
    manageWorkspaceRoles: owner,
    manageCooMaturity: reviewer,
    manageDecisionPacks: reviewer,
    approveAgentActions: owner,
    requestMissionRevision: owner,
    acceptMissionClosure: owner,
    approveFinalDecision: owner,
    approveDependency: owner,
    acceptDeliverable: owner,
    executeWorker: owner,
    recoverExpiredLeases: owner,
    completeArchive: owner,
    independentReview: reviewer,
  };
}

export type CooIndependentReviewSubject = {
  missionAuthorId: string | null | undefined;
  operationalOwnerId?: string | null;
  taskExecutorId?: string | null;
  finalDecisionMakerId?: string | null;
};

function normalizedIdentity(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Fail closed when the author is unknown; never allow a reviewer to review their own work. */
export function canPerformIndependentCooReview(
  role: CooWorkspaceRole | null,
  reviewerId: string | null | undefined,
  subject: CooIndependentReviewSubject,
): boolean {
  if (!cooGovernanceCapabilities(role).independentReview) return false;
  const reviewer = normalizedIdentity(reviewerId);
  const author = normalizedIdentity(subject.missionAuthorId);
  if (!reviewer || !author || reviewer === author) return false;
  const conflicted = [
    subject.operationalOwnerId,
    subject.taskExecutorId,
    subject.finalDecisionMakerId,
  ].map(normalizedIdentity).filter(Boolean);
  return !conflicted.includes(reviewer);
}

/** Fail closed when the evidence reviewer agent also executed the mission or any operational task. */
export function canUseIndependentCooReviewerAgent(
  reviewerAgentId: string | null | undefined,
  missionAgentId: string | null | undefined,
  taskExecutorAgentIds: readonly (string | null | undefined)[] = [],
): boolean {
  const reviewer = normalizedIdentity(reviewerAgentId);
  const missionAgent = normalizedIdentity(missionAgentId);
  if (!reviewer || !missionAgent || reviewer === missionAgent) return false;
  const executors = taskExecutorAgentIds.map(normalizedIdentity).filter(Boolean);
  return !executors.includes(reviewer);
}
