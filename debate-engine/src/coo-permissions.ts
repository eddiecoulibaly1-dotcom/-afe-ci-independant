export type CooWorkspaceRole = "owner" | "admin" | "editor" | "viewer";

export type CooReportCapabilities = {
  readReports: boolean;
  generateReports: boolean;
};

export function cooReportCapabilities(role: CooWorkspaceRole | null, designatedCoo = false): CooReportCapabilities {
  return {
    readReports: role !== null,
    generateReports: role === "owner" || role === "admin" || (role === "editor" && designatedCoo),
  };
}
