# Workspace role delegation

The workspace owner is the only actor who may grant, modify or remove the `admin` role. An administrator may manage existing and new `editor` and `viewer` members only. Editors and viewers cannot manage membership.

The same fail-closed policy is applied to direct member addition, role changes, member removal and email invitations. Ownership is derived only from `debate_workspaces.owner_id`; a membership row cannot confer `owner`. Malformed or forged roles are rejected rather than elevated.

No database migration is required for this application-layer policy.
