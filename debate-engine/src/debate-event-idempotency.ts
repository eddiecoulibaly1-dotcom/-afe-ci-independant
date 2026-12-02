import { createHash } from "node:crypto";

export function debateEventIdempotencyKey(
  debateId: string,
  roundId: string,
  eventType: string,
  actor: string
): string {
  const identity = [debateId, roundId, eventType, actor].map(value => value.trim());
  if (identity.some(value => !value)) throw new Error("Debate event idempotency identity is incomplete");
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

export function isMissingDebateEventIdempotencyColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /(?:PGRST204|42703)/i.test(message)
    && /idempotency_key/i.test(message)
    && /debate_events/i.test(message);
}
