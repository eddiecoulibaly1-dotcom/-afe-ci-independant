# COO task-result preflight

The autonomous worker previously recorded a mission deliverables event and an evidence-review event before the task synchronizer checked whether the model had returned exactly one result for every expected COO task.

A malformed, duplicate, missing, or unexpected task result could therefore create misleading review/audit events before the attempt was rejected and retried.

## Change

- Validate expected and returned task identifiers as an exact one-to-one set.
- Reject empty, duplicate or whitespace-padded identifiers on either side.
- Validate task status, finite progress in the 0–100 range, a concrete deliverable (at least 20 characters) for completed tasks, and a non-empty reason for blocked tasks.
- Run the full preflight in both the scheduled worker and authenticated workspace worker before any deliverable or review event is persisted.
- Keep the atomic task-result RPC as the final database synchronization boundary; the existing lease/publication fence remains in place.

## Scope and limits

This is a preflight guard, not a database transaction. It prevents invalid task coverage from producing pre-validation side effects. A later database/RPC failure can still require a retry after an event has been recorded; full cross-write atomicity requires a separately reviewed database operation and an isolated Preview database, neither of which is assumed here.

No database migration or live worker execution was performed.
