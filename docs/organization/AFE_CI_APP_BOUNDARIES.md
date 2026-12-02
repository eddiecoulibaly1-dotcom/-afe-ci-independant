# AFE-CI application boundary rules

The monorepo currently hosts two separately governed products. Until source roots are fully separated, pull requests must use explicit path ownership.

## COO / Autonomous Organization

The COO workflow runs only for pull requests targeting `feature/autonomous-organization-v1`. Its allowlist covers COO modules, organization/mission coordination modules, autonomous-agent worker code, COO tests/docs/migrations, this boundary document, the COO CI workflow and the reciprocal scope-guard tooling.

## Debate Engine

Debate Engine pull requests target `feature/debate-engine-v2-1` and remain limited to the Debate Engine application directory and its workflow, tests, migrations and documentation. The Debate Engine-side guard rejects COO-owned paths.

## Default-deny policy

For a COO pull request, shared server files, package manifests, lockfiles, Vercel configuration, Debate Engine routes/engine/evidence/providers/workspace code, and unclassified paths are denied. They require an explicit architecture decision and must not be silently treated as COO-owned.

The two CI workflows are branch-scoped: the COO test job runs on pushes to its reference branch and pull requests targeting that branch; the Debate Engine job runs on its own reference branch. A skipped non-target workflow is not a passing validation for the other application.

No source files are moved and no Vercel project settings or Production deployments are changed by this guard.
