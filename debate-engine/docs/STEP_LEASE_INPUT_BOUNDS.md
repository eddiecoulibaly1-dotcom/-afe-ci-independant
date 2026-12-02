# Durable execution step lease input bounds

The SQL claim RPC already rejects lease values outside 30–300 seconds. The TypeScript persistence boundary now normalizes optional or invalid caller inputs before invoking that RPC.

## Contract

- Default lease: 120 seconds.
- Minimum lease: 30 seconds.
- Maximum lease: 300 seconds.
- NaN and infinities fall back to the finite default.
- Finite values are rounded and clamped before serialization.

The server's configured 300-second lease remains unchanged. No database migration or live database operation is required.
