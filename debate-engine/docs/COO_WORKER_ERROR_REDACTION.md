# COO worker error redaction

The autonomous-agent worker must not persist raw provider, PostgREST, network, or runtime exception text in mission failures, worker ticks, audit events, or HTTP responses.

## Contract

- Retry classification may inspect the original exception in process memory.
- Only a fixed allowlist of failure codes and fixed French messages may be persisted or returned.
- Supabase error bodies are never copied into thrown errors.
- Retryability, attempt limits, Retry-After bounds, and lease-token checks remain unchanged.
- The same redaction applies to scheduled worker execution and authenticated workspace execution.

## Verification

The coo-worker-error-safety test checks the allowlist and verifies that mission failure records, worker ticks, audit payloads, and HTTP responses use the bounded message. No database migration or live worker execution is required.
