import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { selectMissingDebateEvidenceRows, debateEvidenceIdempotencyKey, isMissingDebateEvidenceIdempotencyColumn, withDebateSaveLock, type DebateEvidenceReplayRow } from "../src/evidence-idempotency.js";

type Candidate = DebateEvidenceReplayRow & { metadata: Record<string, unknown>; title: string };

function candidate(roundId: string, claimId: string, sourceRef: string): Candidate {
  return {
    round_id: roundId,
    url: /^https?:\/\//i.test(sourceRef) ? sourceRef : null,
    title: `${claimId} evidence reference`,
    metadata: { claim_id: claimId, source_ref: sourceRef }
  };
}

test("same-process saves serialize by debate id without blocking another debate", async () => {
  const events: string[] = [];
  let releaseFirst: (() => void) | undefined;
  const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
  const first = withDebateSaveLock("debate-1", async () => { events.push("first:start"); await gate; events.push("first:end"); });
  const second = withDebateSaveLock("debate-1", async () => { events.push("second:start"); });
  const parallel = withDebateSaveLock("debate-2", async () => { events.push("parallel:start"); });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(events.includes("first:start"));
  assert.ok(events.includes("parallel:start"));
  assert.ok(!events.includes("second:start"));
  releaseFirst?.();
  await Promise.all([first, second, parallel]);
  assert.ok(events.indexOf("first:end") < events.indexOf("second:start"));
});

test("a failed save releases its same-debate queue for the next retry", async () => {
  const failed = withDebateSaveLock("debate-retry", async () => { throw new Error("simulated failure"); });
  let retried = false;
  const retry = withDebateSaveLock("debate-retry", async () => { retried = true; });
  await assert.rejects(failed, /simulated failure/);
  await retry;
  assert.equal(retried, true);
});

test("evidence replay omits rows already stored for the same round, claim and source", () => {
  const existing = [candidate("round-1", "claim-1", "https://example.com/source-a")];
  const incoming = [
    candidate("round-1", "claim-1", "https://example.com/source-a"),
    candidate("round-1", "claim-1", "https://example.com/source-b")
  ];
  assert.deepEqual(
    selectMissingDebateEvidenceRows(incoming, existing).map(row => row.metadata.source_ref),
    ["https://example.com/source-b"]
  );
});

test("evidence replay deduplicates repeated references within the same batch", () => {
  const incoming = [
    candidate("round-1", "claim-1", "source:abc"),
    candidate("round-1", "claim-1", "source:abc"),
    candidate("round-1", "claim-1", "source:def")
  ];
  assert.deepEqual(
    selectMissingDebateEvidenceRows(incoming, []).map(row => row.metadata.source_ref),
    ["source:abc", "source:def"]
  );
});

test("evidence identity is isolated by round and claim", () => {
  const incoming = [
    candidate("round-1", "claim-1", "source:abc"),
    candidate("round-2", "claim-1", "source:abc"),
    candidate("round-1", "claim-2", "source:abc")
  ];
  assert.equal(selectMissingDebateEvidenceRows(incoming, []).length, 3);
});

test("legacy URL evidence rows remain deduplicated without source_ref metadata", () => {
  const legacy: DebateEvidenceReplayRow[] = [{
    round_id: "round-1",
    url: "https://example.com/legacy",
    metadata: { claim_id: "claim-1" }
  }];
  assert.equal(
    selectMissingDebateEvidenceRows([candidate("round-1", "claim-1", "https://example.com/legacy")], legacy).length,
    0
  );
});

test("legacy non-URL evidence conservatively suppresses new references for that claim", () => {
  const legacy: DebateEvidenceReplayRow[] = [{
    round_id: "round-1",
    url: null,
    metadata: { claim_id: "claim-1" }
  }];
  assert.equal(
    selectMissingDebateEvidenceRows([candidate("round-1", "claim-1", "source:new")], legacy).length,
    0
  );
  assert.equal(
    selectMissingDebateEvidenceRows([candidate("round-1", "claim-2", "source:new")], legacy).length,
    1
  );
});

test("evidence rows without a stable identity fail closed", () => {
  assert.throws(
    () => selectMissingDebateEvidenceRows([{ round_id: "round-1", url: null, metadata: { claim_id: "claim-1" } }], []),
    /identity is incomplete/
  );
});

test("Supabase persistence serializes same-process saves before read-before-write replay checks", () => {
  const store = readFileSync(fileURLToPath(new URL("../src/supabase-store.ts", import.meta.url)), "utf8");
  assert.match(store, /withDebateSaveLock\(debate\.id/);
  assert.match(store, /saveDebateToSupabaseUnlocked/);
});

test("Supabase persistence checks existing evidence before inserting replay-safe rows", () => {
  const store = readFileSync(
    fileURLToPath(new URL("../src/supabase-store.ts", import.meta.url)),
    "utf8"
  );
  assert.match(store, /source_ref:ref/);
  assert.match(store, /selectMissingDebateEvidenceRows\(evidenceRows,existingEvidence\)/);
  assert.match(store, /debate_evidence\?debate_id=eq/);
});


test("database evidence key is deterministic and scoped to round, claim and source", () => {
  const key = debateEvidenceIdempotencyKey("round-1", "claim-1", "source:abc");
  assert.equal(key, debateEvidenceIdempotencyKey("round-1", "claim-1", "source:abc"));
  assert.notEqual(key, debateEvidenceIdempotencyKey("round-2", "claim-1", "source:abc"));
  assert.notEqual(key, debateEvidenceIdempotencyKey("round-1", "claim-2", "source:abc"));
  assert.notEqual(key, debateEvidenceIdempotencyKey("round-1", "claim-1", "source:def"));
  assert.throws(() => debateEvidenceIdempotencyKey("", "claim-1", "source:abc"), /identity is incomplete/);
});

test("missing idempotency column is distinguished from unrelated database failures", () => {
  assert.equal(isMissingDebateEvidenceIdempotencyColumn(new Error("Supabase 400: PGRST204 Could not find the 'idempotency_key' column of 'debate_evidence' in the schema cache")), true);
  assert.equal(isMissingDebateEvidenceIdempotencyColumn(new Error("Supabase 503: upstream unavailable")), false);
  assert.equal(isMissingDebateEvidenceIdempotencyColumn(new Error("Supabase 400: PGRST204 Could not find the 'idempotency_key' column of 'debate_events' in the schema cache")), false);
  assert.equal(isMissingDebateEvidenceIdempotencyColumn(new Error("Supabase 400: PGRST204 Could not find the 'status' column of 'debate_evidence' in the schema cache")), false);
  assert.equal(isMissingDebateEvidenceIdempotencyColumn(new Error("Supabase 400: idempotency_key does not exist")), false);
});

test("evidence persistence uses unique-key upsert when the additive migration is available", () => {
  const store = readFileSync(fileURLToPath(new URL("../src/supabase-store.ts", import.meta.url)), "utf8");
  assert.match(store, /debate_evidence\?select=idempotency_key&limit=0/);
  assert.match(store, /debate_evidence\?on_conflict=idempotency_key/);
  assert.match(store, /resolution=ignore-duplicates,return=minimal/);
  assert.match(store, /isMissingDebateEvidenceIdempotencyColumn/);
  assert.match(store, /selectMissingDebateEvidenceRows\(evidenceRows,existingEvidence\)/);
});

test("evidence idempotency migration is additive, unique and reversible", () => {
  const migration = readFileSync(fileURLToPath(new URL("../supabase/migrations/20261202131800_debate_evidence_idempotency_key.sql", import.meta.url)), "utf8");
  assert.match(migration, /add column if not exists idempotency_key text/i);
  assert.match(migration, /create unique index if not exists/i);
  assert.match(migration, /debate_evidence\s*\(idempotency_key\)/i);
  assert.match(migration, /Rollback:/i);
  assert.doesNotMatch(migration, /^\s*(delete|truncate|drop table|drop column)\b/im);
});

test("replay documentation states that unique-key migrations are prepared but not applied", () => {
  const docs = readFileSync(fileURLToPath(new URL("../docs/EVIDENCE_REPLAY_DEDUPLICATION.md", import.meta.url)), "utf8");
  assert.ok(docs.includes("prepared but not applied"));
  assert.ok(docs.includes("isolated Preview/test database"));
  assert.doesNotMatch(docs, /No migration was applied or prepared for execution/);
});
