export type CooFailureCode =
  | "PREVIEW_DATABASE_ISOLATION_REQUIRED"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "REMOTE_SERVER_ERROR"
  | "COO_ORCHESTRATION_FAILED"
  | "COO_REQUEST_FAILED";

const SAFE_MESSAGES: Record<CooFailureCode, string> = {
  PREVIEW_DATABASE_ISOLATION_REQUIRED: "Exécution COO bloquée : l’isolation de la base Preview n’est pas confirmée.",
  RATE_LIMITED: "Le service distant limite temporairement les requêtes.",
  TIMEOUT: "L’opération COO a dépassé le délai autorisé.",
  REMOTE_SERVER_ERROR: "Un service distant est temporairement indisponible.",
  COO_ORCHESTRATION_FAILED: "L’orchestration COO a échoué. Consultez les diagnostics sécurisés.",
  COO_REQUEST_FAILED: "La requête COO n’a pas abouti. Consultez les diagnostics sécurisés."
};

const SAFE_CODES = new Set<CooFailureCode>(Object.keys(SAFE_MESSAGES) as CooFailureCode[]);

export function classifyCooFailure(error: unknown): CooFailureCode {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/PREVIEW_DATABASE_ISOLATION_REQUIRED|PREVIEW_DB_ISOLATION_REQUIRED/i.test(message)) return "PREVIEW_DATABASE_ISOLATION_REQUIRED";
  if (/429|rate.?limit|too many requests/i.test(message)) return "RATE_LIMITED";
  if (/timeout|timed out|ETIMEDOUT|AbortError|aborted/i.test(message)) return "TIMEOUT";
  if (/COO_PERSISTENCE_FAILED|supabase|postgrest|PGRST|database|ECONNRESET|ECONNREFUSED|fetch failed|HTTP 5\d\d/i.test(message)) return "REMOTE_SERVER_ERROR";
  return "COO_ORCHESTRATION_FAILED";
}

export function safeCooFailureMessage(code: unknown): string {
  const normalized = typeof code === "string" && SAFE_CODES.has(code as CooFailureCode)
    ? code as CooFailureCode
    : "COO_REQUEST_FAILED";
  return SAFE_MESSAGES[normalized];
}

export function makeCooSafeHttpError(message: string, status = 400): Error & { status: number; cooSafeHttpMessage: true } {
  return Object.assign(new Error(message), { status, cooSafeHttpMessage: true as const });
}

export function toSafeCooHttpError(error: unknown): { status: number; message: string; code: string } {
  const candidate = error && typeof error === "object" ? error as { status?: unknown; cooSafeHttpMessage?: unknown } : {};
  const status = Number.isInteger(candidate.status) ? Number(candidate.status) : 500;
  if (error instanceof Error && candidate.cooSafeHttpMessage === true) {
    return { status: status >= 400 && status <= 599 ? status : 400, message: error.message, code: status >= 500 ? "COO_OPERATIONAL_ERROR" : "COO_VALIDATION_ERROR" };
  }
  if (status === 413) return { status: 413, message: "Requête trop volumineuse.", code: "REQUEST_TOO_LARGE" };
  const code = classifyCooFailure(error);
  const responseStatus = status === 503 && code === "PREVIEW_DATABASE_ISOLATION_REQUIRED"
    ? 503
    : status >= 500 ? 500 : 502;
  return { status: responseStatus, message: safeCooFailureMessage(code), code };
}
