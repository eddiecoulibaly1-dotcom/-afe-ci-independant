/**
 * Preview/local worker execution is fail-closed unless the operator explicitly
 * confirms that the environment's database is isolated from Production.
 * Production cron behavior is preserved; this helper never changes DB state.
 */
export function isCooWorkerExecutionAllowed(environment: string | undefined, previewDbIsolated: string | undefined): boolean {
  if (environment === "production") return true;
  return previewDbIsolated?.trim().toLowerCase() === "true";
}
