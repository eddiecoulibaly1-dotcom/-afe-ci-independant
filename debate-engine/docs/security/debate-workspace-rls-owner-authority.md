# Debate Engine — workspace owner authority in RLS

## Finding

The application resolver now treats `debate_workspaces.owner_id` as the authoritative ownership source. Some database policies still relied on a membership row containing the `owner` role, while the workspace read policies did not consistently grant the persisted owner access to debate and child records.

That creates a mismatch between server-side authorization and direct authenticated Supabase access.

## Change prepared

Migration `20261201160000_debate_workspace_owner_authority_rls.sql`:

- Uses `debate_workspaces.owner_id` for actual workspace-owner access.
- Allows non-owner workspace write access only for `admin` and `editor` memberships.
- Updates debate, round, event, hypothesis, evidence and decision read policies so the persisted workspace owner can read the complete debate record.
- Applies the same authoritative-owner check to share-link select, insert, update and delete policies.
- Validates the new target debate in the share-link update `WITH CHECK`, not only the old row.
- Does not alter tables, rows, grants, secrets or environment variables.

## Validation and deployment gate

The accompanying Node test checks all affected policy definitions and the rollback artifact. It is a static migration-contract test, not a live PostgreSQL/RLS integration test.

**Ne pas appliquer cette migration tant que la base Supabase Preview/test n'est pas explicitement confirmée comme isolée de Production.** La migration est uniquement préparée dans cette branche de développement pour revue. Aucune migration distante n'a été exécutée.

Before application, require:

1. Exact-head Debate Engine CI green.
2. A disposable or confirmed isolated Preview/test PostgreSQL database.
3. A live RLS matrix for workspace owner, admin, editor, viewer, forged Owner membership and direct-share editor.
4. Verification that the persisted owner can read all child records.
5. Confirmation that a forged Owner membership cannot update debates or manage share links.

## Rollback

The corresponding rollback script is:

`supabase/rollback/20261201160000_debate_workspace_owner_authority_rls.rollback.sql`

It restores the previous policy definitions. It intentionally restores the previous membership-role semantics and is only an emergency rollback, not the preferred steady state.
