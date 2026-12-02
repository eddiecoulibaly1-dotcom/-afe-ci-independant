import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { debateEventIdempotencyKey, isMissingDebateEventIdempotencyColumn } from "../src/debate-event-idempotency.js";

test("debate event idempotency key is deterministic and scoped to the round event identity", () => {
  const key = debateEventIdempotencyKey("debate-1", "round-1", "architect_proposal", "architect");
  assert.equal(key, debateEventIdempotencyKey("debate-1", "round-1", "architect_proposal", "architect"));
  assert.notEqual(key, debateEventIdempotencyKey("debate-1", "round-2", "architect_proposal", "architect"));
  assert.notEqual(key, debateEventIdempotencyKey("debate-1", "round-1", "judge_decision", "judge"));
  assert.notEqual(key, debateEventIdempotencyKey("debate-2", "round-1", "architect_proposal", "architect"));
});

test("debate event idempotency key rejects incomplete identities", () => {
  assert.throws(() => debateEventIdempotencyKey("", "round-1", "event", "actor"), /identity is incomplete/);
  assert.throws(() => debateEventIdempotencyKey("debate-1", " ", "event", "actor"), /identity is incomplete/);
});

test("missing event idempotency column detection is limited to the expected schema error", () => {
  assert.equal(isMissingDebateEventIdempotencyColumn(new Error("Supabase 400: PGRST204 Could not find the 'idempotency_key' column of 'debate_events' in the schema cache")), true);
  assert.equal(isMissingDebateEventIdempotencyColumn(new Error("Supabase 503: upstream unavailable")), false);
  assert.equal(isMissingDebateEventIdempotencyColumn(new Error("Supabase 400: invalid input syntax")), false);
});

test("event persistence uses a unique-key upsert and keeps a legacy fallback", () => {
  const store = readFileSync(fileURLToPath(new URL("../src/supabase-store.ts", import.meta.url)), "utf8");
  assert.ok(store.includes("debate_events?select=idempotency_key&limit=0"));
  assert.ok(store.includes("debate_events?on_conflict=idempotency_key"));
  assert.ok(store.includes("debateEventIdempotencyKey(debate.id,roundId,event.event_type,event.actor)"));
  assert.ok(store.includes("isMissingDebateEventIdempotencyColumn(error)"));
  assert.ok(store.includes('existingTypes.has(event.event_type+":"+event.actor)'));
});

test("debate event idempotency migration is additive and reversible", () => {
  const migration = readFileSync(fileURLToPath(new URL("../supabase/migrations/20261202135000_debate_event_idempotency_key.sql", import.meta.url)), "utf8");
  assert.match(migration, /add column if not exists idempotency_key text/i);
  assert.match(migration, /create unique index if not exists/i);
  assert.match(migration, /debate_events\s*\(idempotency_key\)/i);
  assert.match(migration, /Rollback:/i);
  assert.doesNotMatch(migration, /^\s*(delete|truncate|drop table|drop column)\b/im);
});
