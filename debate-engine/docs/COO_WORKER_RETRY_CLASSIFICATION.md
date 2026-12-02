# COO worker transport failure classification

The worker error-redaction contract proposed separately in PR #252 replaces raw transport exceptions with fixed internal sentinels. This PR adds retry-classification support for those sentinels so their operational meaning is preserved without needing raw exception text. Until PR #252 is integrated, this mapping is dormant on the reference branch; the unit tests exercise the contract independently.

| Internal sentinel | Retryable | Classification |
| --- | --- | --- |
| `WORKER_NETWORK_TRANSIENT` | Yes | `NETWORK_TRANSIENT` |
| `WORKER_RESPONSE_READ_FAILED` | Yes | `NETWORK_TRANSIENT` |
| `WORKER_INVALID_JSON_RESPONSE` | Yes | `REMOTE_SERVER_ERROR` |

A bounded `Retry-After` value remains supported and capped by the existing retry policy. HTTP 4xx validation/authentication responses remain non-retryable, while rate limits and upstream 5xx responses remain retryable.

No database schema change or live worker execution is required.
