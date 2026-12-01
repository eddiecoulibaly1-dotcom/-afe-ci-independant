# Durable debate execution recovery

The append-only execution-step journal is the recovery source only for **valid completed snapshots**. Recovery must not turn malformed or untrusted journal data into a debate state.

## Snapshot eligibility

A journal record is considered for snapshot restoration only when:

- its round number is a positive integer;
- its agent role is one of Architect, Red Team or Judge;
- its status is `completed`;
- its creation timestamp is parseable;
- the snapshot is a non-array object with a nonempty debate ID and question, a known debate status, and a rounds array;
- an optional config has a valid bounded integer `maxRounds` (1–100).

Ineligible records are ignored; the persisted debate remains the fallback if no eligible snapshot exists.

## Ordering

Valid snapshots are applied in ascending round, then timestamp, then role order (Architect → Red Team → Judge). Role order makes equal-timestamp entries deterministic. The next execution selection is bounded to 100 rounds and still selects the first role without a completed journal entry; claim/lease logic remains responsible for concurrency and retry ownership.

## Regression coverage

Tests cover valid recovery, failed/running records, null and string payloads, arrays, invalid round numbers, unknown roles, invalid timestamps, invalid round configuration, equal-timestamp ordering and no-next-step recovery conflict.
