# Evidence status contract

A reference supplied by an agent is not, by itself, evidence that the referenced material exists, is accessible, or supports the claim.

- `unsupported`: no usable reference was supplied.
- `unverified`: one or more non-empty references were declared, but their content has not been examined.
- `supported`: reserved for a future verification step that has actually inspected the source and established support.
- `contradicted`: reserved for a future verification step that has inspected the source and established a contradiction.
- `not_required`: the claim is an opinion or explicitly does not require external evidence.

The current audit does not fetch URLs and therefore must never emit `supported` or `contradicted`. High-impact factual claims with either `unsupported` or `unverified` status remain blocking. Unverified references contribute zero to evidence confidence. This is intentionally conservative: claim confidence supplied by an agent is not source-verification confidence.
