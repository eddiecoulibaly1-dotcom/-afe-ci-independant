export type CooDispatchRecoveryTask = { coo_task_key: unknown };

/** Pure completeness check for a read-back after an RPC outcome became ambiguous. */
export function validateAmbiguousCooDispatchRecovery(
  missionId: unknown,
  missionKey: string,
  expectedTaskCount: number,
  tasks: CooDispatchRecoveryTask[]
): { missionId: string; taskCount: number } | null {
  if (typeof missionKey !== "string" || !missionKey.trim() || missionKey !== missionKey.trim()) {
    throw new Error("Invalid stable mission key for dispatch recovery.");
  }
  if (missionId == null || missionId === "") return null;
  if (typeof missionId !== "string" || !missionId.trim()) {
    throw new Error("Invalid mission ID for dispatch recovery.");
  }
  if (!Number.isSafeInteger(expectedTaskCount) || expectedTaskCount < 1) {
    throw new Error("Invalid expected task count for dispatch recovery.");
  }
  const expectedKeys = Array.from({ length: expectedTaskCount }, (_, index) => missionKey + ":task:" + index);
  const actualKeys = tasks.map(task => {
    if (typeof task.coo_task_key !== "string" || !task.coo_task_key.trim()) {
      throw new Error("Invalid stable task key in dispatch recovery; no automatic redispatch.");
    }
    return task.coo_task_key;
  });
  const complete = expectedKeys.every(key => actualKeys.includes(key)) &&
    actualKeys.length === expectedTaskCount && new Set(actualKeys).size === expectedTaskCount;
  if (!complete) {
    throw new Error("Ambiguous RPC result: mission found but task set incomplete or inconsistent. No automatic redispatch; recovery required.");
  }
  return { missionId, taskCount: tasks.length };
}
