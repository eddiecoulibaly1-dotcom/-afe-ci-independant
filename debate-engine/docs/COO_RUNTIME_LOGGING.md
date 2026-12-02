# COO runtime logging safety

The E13.6 runtime logger is intentionally structured and allowlisted. It records lifecycle events for COO requests and internal report-worker calls, with a correlation ID and optional workspace context.

## Allowed values

- Event names are limited to the registered COO request, worker-gate, worker-tick and report-worker lifecycle events.
- HTTP method, route resource, operation, outcome, worker mode and error code are validated against fixed enums.
- Entity identifiers must match the bounded identifier format exactly; leading or trailing whitespace is rejected rather than silently normalized. Null entity IDs remain null.
- Start timestamps must be safe integer millisecond values, finite, nonnegative and no later than server time. Invalid, fractional, nonnumeric and future values fall back to server time, preventing negative request durations.
- Status, duration and counters must be finite integers within the field-specific bounds.
- Boolean operational flags accept only actual booleans.

Unknown fields, invalid values and unregistered event names are omitted or mapped to `invalid_event`. No request body, prompts, authorization headers, raw exception text, provider payloads, or arbitrary string fields are logged.

## Verification

The unit suite exercises allowed values, redaction, invalid enum values, invalid numeric values, malformed identifiers, timestamp boundaries and event-name rejection. CI is the authoritative test/build gate; runtime logs being absent is not proof that an endpoint was exercised.
