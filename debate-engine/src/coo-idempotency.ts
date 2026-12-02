import { createHash } from "node:crypto";

export type CooIdempotencyScope = { workspaceId: string; missionId: string; operation: string; leaseToken?: string };

function canonicalizeCooPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeCooPayload);
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    return Object.keys(source).sort().reduce<Record<string, unknown>>((result, key) => {
      result[key] = canonicalizeCooPayload(source[key]);
      return result;
    }, {});
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value;
}

/** Stable fingerprint for a logical mission event, independent of JSON object key order. */
export function cooMissionEventIdempotencyKey(input: {
  workspaceId: string;
  missionId: string;
  eventType: string;
  payload: Record<string, unknown>;
}): string {
  const identity = [input.workspaceId, input.missionId, input.eventType].map(value => value.trim());
  if (identity.some(value => !value)) throw new Error("COO mission event identity must be non-empty.");
  const canonical = JSON.stringify([identity[0], identity[1], identity[2], canonicalizeCooPayload(input.payload)]);
  const digest = createHash("sha256").update(canonical).digest("hex");
  return "coo:" + identity[2] + ":" + digest;
}

/** Stable, deterministic identity for one logical COO side-effect. */
export function cooIdempotencyKey(scope: CooIdempotencyScope): string {
  const parts = [scope.workspaceId, scope.missionId, scope.operation, scope.leaseToken ?? "logical"];
  if (parts.some(part => !part.trim())) throw new Error("COO idempotency key components must be non-empty.");
  return parts.map(part => encodeURIComponent(part)).join(":");
}

/** Reject duplicate task results instead of silently collapsing them in a Map. */
export function validateUniqueCooTaskResults<T extends { taskId: unknown }>(results: T[]): string[] {
  const ids = results.map(result => String(result.taskId ?? "").trim());
  if (ids.some(id => !id)) throw new Error("COO task result contains an empty taskId.");
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate COO task result taskId detected; refusing synchronization.");
  return ids;
}

/** Publication must be fenced to the current claim; stale claims never publish. */
export function assertCooPublicationFence(claim: { mission_id: string; workspace_id: string; lease_token: string }, expected: { missionId: string; workspaceId: string; leaseToken: string }): void {
  if (claim.mission_id !== expected.missionId || claim.workspace_id !== expected.workspaceId || claim.lease_token !== expected.leaseToken) {
    throw new Error("COO publication fence mismatch: stale or foreign claim.");
  }
}


/** Require an exact one-to-one mapping between expected COO tasks and model results. */
export function validateCooTaskResultCoverage<T extends { taskId: unknown }>(
  expectedTaskIds: unknown[],
  results: T[]
): string[] {
  const rawExpected = expectedTaskIds.map(id => String(id ?? ""));
  const expected = rawExpected.map(id => id.trim());
  if (expected.some(id => !id) || new Set(expected).size !== expected.length) {
    throw new Error("COO expected task list contains an empty or duplicate taskId.");
  }
  if (rawExpected.some((id, index) => id !== expected[index])) {
    throw new Error("COO expected taskId contains surrounding whitespace.");
  }
  const rawActual = results.map(result => String(result.taskId ?? ""));
  const actual = validateUniqueCooTaskResults(results);
  if (rawActual.some((id, index) => id !== actual[index])) {
    throw new Error("COO task result taskId contains surrounding whitespace.");
  }
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  if (
    expected.length !== actual.length ||
    expected.some(id => !actualSet.has(id)) ||
    actual.some(id => !expectedSet.has(id))
  ) {
    throw new Error("Le résultat de mission ne couvre pas toutes les tâches COO attendues.");
  }
  return actual;
}
