export type CooEvidenceExportRole = "owner" | "admin" | "editor" | "viewer";

const EXPORT_ROLES = new Set<CooEvidenceExportRole>(["owner", "admin", "editor"]);

export function canExportCooEvidence(role: unknown): role is Exclude<CooEvidenceExportRole, "viewer"> {
  return typeof role === "string" && EXPORT_ROLES.has(role as CooEvidenceExportRole);
}

export type CooEvidenceExportFormat = "json" | "csv";

export function isCooEvidenceExportFormat(value: unknown): value is CooEvidenceExportFormat {
  return value === "json" || value === "csv";
}

export function cooEvidenceExportFilename(runId: string, format: CooEvidenceExportFormat): string {
  const safeRunId = String(runId).replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) || "run";
  return "coo-dg-evidence-" + safeRunId + "." + format;
}
