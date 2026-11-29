export type PublicationRecoveryScope = { missionId: string; workspaceId: string };

export type PublicationRecoveryMission = {
  id?: unknown;
  workspace_id?: unknown;
  input_context?: Record<string, unknown> | null;
  status?: unknown;
  lease_token?: unknown;
  lease_expires_at?: unknown;
  progress_percent?: unknown;
  blocked_reason?: unknown;
  result?: Record<string, unknown> | null;
};

export type PublicationRecoveryEvent = {
  mission_id?: unknown;
  workspace_id?: unknown;
  event_type?: unknown;
  created_at?: unknown;
  payload?: Record<string, unknown> | null;
};

export type RecoveredPublication = {
  complete: boolean;
  publicationId: string;
  blockedCount: number;
  progressPercent: number;
};

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonicalJson(record[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}
function sameJson(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}
function hasExactKeys(value: unknown, expected: readonly string[]): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  retur¶»§q«^