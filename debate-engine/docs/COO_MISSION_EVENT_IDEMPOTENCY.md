# COO Mission Event Idempotency

The autonomous worker records mission.deliverables.submitted and mission.evidence.reviewed before the final task-result synchronization and pause transition.

Each logical event now receives a deterministic SHA-256 idempotency key derived from:
- workspace ID;
- mission ID;
- event type;
- canonical JSON payload (object keys sorted recursively).

Before inserting an event, the worker queries the exact JSONB `payload->>idempotency_key` for that workspace, mission and event type, returning at most one matching row. This avoids a bounded 1,000-event scan and keeps lookup cost independent of the mission's event history. The key is also stored in the event payload for audit and replay diagnosis.

This protects sequential retries and crash/replay paths where the event write succeeded but a later operation failed. The existing lease heartbeat and publication fence remain in force.

## Important limitation

The read-before-write guard is not a database uniqueness constraint. It does not provide a strict cross-instance atomic guarantee if two valid workers can pass the read concurrently. A future additive unique index/RPC may be required after Preview database isolation is verified. No migration is applied by this change.
