/**
 * Provider call and durable-step lease limits.
 * A single agent may traverse four provider attempts in the worst case
 * (primary, same-provider fallback, secondary provider, alternate model).
 */
export const MIN_PROVIDER_TIMEOUT_MS = 10_000;
export const MAX_PROVIDER_TIMEOUT_MS = 60_000;
export const MAX_PROVIDER_CALLS_PER_STEP = 4;
export const MIN_STEP_LEASE_SECONDS = 30;
export const MAX_STEP_LEASE_SECONDS = 300;
export const DEFAULT_STEP_LEASE_SECONDS = 120;
export const STEP_LEASE_SECONDS = MAX_STEP_LEASE_SECONDS;
export const STEP_LEASE_SAFETY_MARGIN_MS = 60_000;
export const MAX_PROVIDER_CHAIN_BUDGET_MS = MAX_PROVIDER_TIMEOUT_MS * MAX_PROVIDER_CALLS_PER_STEP;

export function normalizeStepLeaseSeconds(raw: number | undefined, fallback = DEFAULT_STEP_LEASE_SECONDS): number {
  const safeFallback = Number.isFinite(fallback)
    ? Math.min(MAX_STEP_LEASE_SECONDS, Math.max(MIN_STEP_LEASE_SECONDS, Math.round(fallback)))
    : DEFAULT_STEP_LEASE_SECONDS;
  const candidate = raw === undefined ? safeFallback : raw;
  const value = Number.isFinite(candidate) ? candidate : safeFallback;
  return Math.min(MAX_STEP_LEASE_SECONDS, Math.max(MIN_STEP_LEASE_SECONDS, Math.round(value)));
}

export function normalizeProviderTimeout(raw: string | undefined, fallback: number): number {
  const parsed = raw?.trim() ? Number(raw) : fallback;
  const value = Number.isFinite(parsed) ? parsed : fallback;
  return Math.min(MAX_PROVIDER_TIMEOUT_MS, Math.max(MIN_PROVIDER_TIMEOUT_MS, Math.round(value)));
}
