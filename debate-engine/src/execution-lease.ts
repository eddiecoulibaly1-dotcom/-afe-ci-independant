/**
 * Provider call and durable-step lease limits.
 * A single agent may traverse four provider attempts in the worst case
 * (primary, same-provider fallback, secondary provider, alternate model).
 */
export const MIN_PROVIDER_TIMEOUT_MS = 10_000;
export const MAX_PROVIDER_TIMEOUT_MS = 60_000;
export const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;
export const MAX_PROVIDER_CALLS_PER_STEP = 4;
export const STEP_LEASE_SECONDS = 300;
export const STEP_LEASE_SAFETY_MARGIN_MS = 60_000;
export const MAX_PROVIDER_CHAIN_BUDGET_MS = MAX_PROVIDER_TIMEOUT_MS * MAX_PROVIDER_CALLS_PER_STEP;

export function normalizeProviderTimeout(
  raw: string | undefined,
  fallback: number = DEFAULT_PROVIDER_TIMEOUT_MS
): number {
  const safeFallback = Number.isFinite(fallback)
    ? Math.min(MAX_PROVIDER_TIMEOUT_MS, Math.max(MIN_PROVIDER_TIMEOUT_MS, Math.round(fallback)))
    : DEFAULT_PROVIDER_TIMEOUT_MS;
  const parsed = raw?.trim() ? Number(raw) : safeFallback;
  const value = Number.isFinite(parsed) ? parsed : safeFallback;
  return Math.min(MAX_PROVIDER_TIMEOUT_MS, Math.max(MIN_PROVIDER_TIMEOUT_MS, Math.round(value)));
}
