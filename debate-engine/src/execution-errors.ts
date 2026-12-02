export type DebateFailureCode =
  | "TRANSIENT_AGENT_ERROR"
  | "AI_PROVIDER_UNAVAILABLE"
  | "PERSISTENCE_ERROR"
  | "AGENT_STEP_FAILED";

const SAFE_CODES = new Set<DebateFailureCode>([
  "TRANSIENT_AGENT_ERROR",
  "AI_PROVIDER_UNAVAILABLE",
  "PERSISTENCE_ERROR",
  "AGENT_STEP_FAILED"
]);

const SAFE_MESSAGES: Record<DebateFailureCode, string> = {
  TRANSIENT_AGENT_ERROR: "Provider step failed temporarily; a bounded retry may be attempted.",
  AI_PROVIDER_UNAVAILABLE: "The configured AI provider chain is unavailable; check provider configuration.",
  PERSISTENCE_ERROR: "Durable persistence is unavailable; inspect the redacted persistence diagnostics.",
  AGENT_STEP_FAILED: "The agent step failed; inspect redacted diagnostics."
};

export function normalizeDebateFailureCode(code: unknown): DebateFailureCode {
  return typeof code === "string" && SAFE_CODES.has(code as DebateFailureCode)
    ? code as DebateFailureCode
    : "AGENT_STEP_FAILED";
}

export function classifyDebateFailure(error: unknown): DebateFailureCode {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/DEBATE_PROVIDER_CHAIN_FAILED|OPENAI_CONFIG_ERROR|GEMINI_CONFIG_ERROR|_AUTH_ERROR|_PROVIDER_ERROR|_EMPTY_RESPONSE/i.test(message)) {
    return "AI_PROVIDER_UNAVAILABLE";
  }
  if (/supabase|postgrest|PGRST|database|schema|SQL/i.test(message)) return "PERSISTENCE_ERROR";
  if (/timeout|timed out|ETIMEDOUT|temporar|429|503|ECONNRESET|ECONNREFUSED|fetch failed|network|AbortError|aborted/i.test(message)) {
    return "TRANSIENT_AGENT_ERROR";
  }
  return "AGENT_STEP_FAILED";
}

export function safeDebateFailureMessage(code: unknown): string {
  return SAFE_MESSAGES[normalizeDebateFailureCode(code)];
}

export function safeDebatePersistenceFailureMessage(status: unknown): string {
  const normalizedStatus = Number.isInteger(status) && Number(status) >= 400 && Number(status) <= 599
    ? Number(status)
    : 500;
  return `Supabase persistence request failed (HTTP ${normalizedStatus}).`;
}
