# Durable debate execution recovery

The append-only execution-step journal is the recovery source only for **valid completed snapshots**. Recovery must not turn malformed or untrusted journal data into a debate state.

## Snapshot eligibility

A journal record is considered for snapshot restoration only when:

- its round number is a positive integer;
- its agent role is one of Architect, Red Team or Judge;
- its status is `completed`;
- its creation timestamp is parseable;
- the snapshot is a non-array object with a nonempty debate ID and question, a known debate status, and a rounds array;
- an optional config has a valid bounded integer `maxRounds` (1–100);
- debate, owner and workspace identity match the persisted debate whenever those identity fields are present on the persisted record.

Ineligible records are ignored; the persisted debate remains the fallback if no eligible snapshot exists.

## Deterministic recovery order

Snapshots are applied in ascending round, then **agent progression order** (Architect → Red Team → Judge), then timestamp within the same role. Agent progression is authoritative within a round; timestamps only order repeated completed snapshots for the same role. This prevents clock skew or out-of-order timestamps from allowing an earlier logical role to overwrite a later role's completed state.

The next execution selection is bounded to 100 rounds and still selects the first role without a completed journal entry; claim/lease logic remains responsible for concurrency and retry ownership.

## Regression coverage

Tests cover valid recovery, failed/running records, null and string payloads, arrays, invalid round numbers, unknown roles, invalid timestamps, invalid round configuration, identity mismatch, equal-timestamp ordering, timestamp skew across roles, repeated snapshots for one role and no-next-step recovery conflict.


## Fail-closed journal integrity

Before advancing a running debate, the server checks every row marked completed. If a completed row has a malformed or absent snapshot, an invalid timestamp or role, or a snapshot whose debate, question, user or workspace identity differs from the persisted debate, advancement stops with HTTP 409 and JOURNAL_STATE_INCONSISTENCY. The engine does not skip that row and execute a later agent from stale state. Reconciliation is required before resuming.


## Progression integrity

Before selecting the next step, recovery checks that completed entries form a contiguous prefix of the configured Architect → Red Team → Judge sequence across rounds. A completed role after a missing predecessor, duplicate completed role/round entry, invalid role, or completed round outside the configured bound is treated as journal inconsistency. The API returns `409 JOURNAL_STATE_INCONSISTENCY` and does not replay a predecessor or start another provider step. Failed/running entries without a later completed step remain eligible for the existing retry/claim path.


## Execution-configuration continuity

A completed journal snapshot must preserve the initial debate's execution controls before it can be restored. Recovery compares `maxRounds`, `convergenceScore`, and each configured agent's provider/model pair (Architect, Red Team and Judge). A mismatch or a missing snapshot configuration when the initial debate has one is treated as `JOURNAL_STATE_INCONSISTENCY`; recovery must not silently expand the round budget or switch provider/model settings. This check is local and read-only: it performs no provider call and applies no database migration.


## Recovered round-shape validation

A journal entry marked `completed` is recoverable only when its debate snapshot contains a structurally valid, contiguous round list. Each round must have the expected one-based index, a valid timestamp, an Architect proposal, a Red Team critique with a known verdict, and a Judge decision with a known status and winner. The list cannot exceed the snapshot's configured maximum rounds. A malformed, duplicated, out-of-order, or over-budget round causes recovery to fail closed with `JOURNAL_STATE_INCONSISTENCY`; the server must not restore that snapshot or launch another agent from it.


## Progress endpoint consistency

The read-only `GET /debates/:id/progress` endpoint applies the same completed-snapshot validation and progression-gap checks as `POST /advance`. When the journal contains a valid completed snapshot that was committed before a process interruption, progress returns the recovered snapshot rather than the older persisted debate row. Invalid completed entries or progression gaps return `409 JOURNAL_STATE_INCONSISTENCY`; the endpoint never presents an unvalidated journal payload as current state.
