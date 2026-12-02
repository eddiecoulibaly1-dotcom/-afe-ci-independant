# Provider timeout fallback bounds

Provider timeout configuration is normalized before constructing the OpenAI or Gemini clients.

- Default fallback: 30,000 ms.
- Minimum supported timeout: 10,000 ms.
- Maximum supported timeout: 60,000 ms.
- A missing, blank, malformed, or non-finite environment value uses the finite fallback.
- A non-finite fallback itself is replaced by the default.
- Finite fallback values are rounded and clamped to the supported range.

This prevents `NaN` or infinite timeout values from reaching provider SDK configuration, even when a caller supplies an invalid fallback. No live provider request or database migration is required.
