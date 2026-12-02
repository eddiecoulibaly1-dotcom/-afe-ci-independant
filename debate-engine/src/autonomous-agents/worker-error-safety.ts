export type CooWorkerFailureCode =
  | "RATE_LIMITED"
  | "REQUEST_TIMEOUT"
  | "TIMEOUT"
  | "REMOTE_SERVER_ERROR"
  | "NETWORK_TRANSIENT"
  | "REMOTE_CLIENT_ERROR"
  | "WORKER_VALIDATION_OR_CONFIGURATION"
  | "UNCLASSIFIED_TRANSIENT";

const SAFE_MESSAGES: Record<CooWorkerFailureCode, string> = {
  RATE_LIMITED: "Le service distant limite temporairement les requêtes du worker.",
  REQUEST_TIMEOUT: "Le worker a dépassé le délai autorisé pour cette opération.",
  TIMEOUT: "Le worker a dépassé le délai autorisé pour cette opération.",
  REMOTE_SERVER_ERROR: "Un service distant est temporairement indisponible pour le worker.",
  NETWORK_TRANSIENT: "Une interruption réseau temporaire a empêché l'exécution du worker.",
  REMOTE_CLIENT_ERROR: "Un service distant a refusé la requête du worker.",
  WORKER_VALIDATION_OR_CONFIGURATION: "La configuration ou les données nécessaires au worker sont invalides.",
  UNCLASSIFIED_TRANSIENT: "L'exécution du worker a échoué ; une reprise contrôlée peut être tentée."
};

const SAFE_CODES = new Set<CooWorkerFailureCode>(Object.keys(SAFE_MESSAGES) as CooWorkerFailureCode[]);

/** Convert retry-policy codes to bounded text before persistence, audit or HTTP output. */
export function safeCooWorkerFailure(code: unknown): { code: CooWorkerFailureCode; message: string } {
  const normalized = typeof code === "string" && SAFE_CODES.has(code as CooWorkerFailureCode)
    ? code as CooWorkerFailureCode
    : "UNCLASSIFIED_TRANSIENT";
  return { code: normalized, message: SAFE_MESSAGES[normalized] };
}
