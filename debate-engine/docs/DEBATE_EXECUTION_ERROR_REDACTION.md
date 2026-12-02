# Debate Engine durable failure redaction

Durable step failures and Supabase persistence exceptions must not store raw upstream response bodies. Provider and PostgREST messages can contain private request metadata, internal schema details or credential-adjacent values.

## Contract

- Classify failures into a fixed allowlist: transient agent, unavailable provider chain, persistence failure or generic agent failure.
- Persist only the bounded failure code and its fixed safe message.
- Do not include Supabase response bodies in thrown persistence errors.
- Do not log raw exceptions from the Debate Engine request handler or auth proxy.
- Preserve the existing retry classification and lease-token ownership checks.

## Verification

`execution-errors.test.ts` covers classification, unknown-code fallback, safe message generation, persistence error sanitization and server/store wiring. No migration or live provider call is required.

## Auth proxy response contract

Non-success Supabase Auth responses are mapped to fixed status-based error codes and French-safe messages. Raw upstream Auth error JSON is never returned to the browser. Successful Auth payloads are passed through unchanged because the client requires the session tokens. Malformed successful responses are converted to a generic 502 response. Network failures log only a bounded code.
