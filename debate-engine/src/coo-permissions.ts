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
  return membershipRole === "owner" || membershipRole === "admin" || membershipRole === "editor" || membershipRole === "viewer"
    ? membershipRole
    : null;
}
