# COO worker transport failure classification

The autonomous worker's Supabase adapter emits fixed internal error sentinels for transport and response failures. The retry classifier must preserve their operational meaning without needing raw exception text.

| Internal sentinel | Retryable | Classification |
| --- | --- | --- |
| `WORKER_NETWORK_TRANSIENT` | Yes | `NETWORK_TRANSIENT` |
| `WORKER_RESPONSE_READ_FAILED` | Yes | `NETWORK_TRANSIENT` |
| `WORKER_INVALID_JSON_RESPONSE` | Yes | `REMOTE_SERVER_ERROR` |

A bounded `Retry-After` value remains supported and capped by the existing retry policy. HTTP 4xx validation/authentication responses remain non-retryable, while rate limits and upstream 5xx responses remain retryable.

No database schema change or live worker execution is required.
