# COO error redaction and response boundary

The COO control plane must not persist or return raw upstream exception text. Supabase/PostgREST responses, network failures and provider exceptions can contain implementation details or credential-adjacent data.

## Contract

- Classify failures into a fixed set of bounded codes.
- Persist only the corresponding fixed safe message in orchestration failure records.
- Audit only the bounded failure code; never copy the raw exception into the audit payload.
- Preserve local validation messages only when they are explicitly marked by `makeCooSafeHttpError`.
- Convert untrusted upstream failures to fixed safe HTTP messages.
- Keep the original exception in process memory only long enough to classify it; do not log or persist it.

## Verification

`coo-error-safety.test.ts` covers timeout, rate limiting, upstream persistence failures, unknown codes, safe local validation and orchestration/HTTP wiring. No migration or database mutation is required.
