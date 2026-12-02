# AFE-CI application boundary rules

The monorepo currently hosts two separately governed products. Until source roots are fully separated, pull requests must use explicit path ownership.

## COO / Autonomous Organization

The COO workflow runs on pushes to `feature/autonomous-organization-v1` and on pull requests targeting that branch only. Its allowlist covers COO modules, organization/mission coordination modules, autonomous-agent worker code, COO tests/docs/migrations, this boundary document, the COO CI workflow and the reciprocal scope-guard tooling.

## Debate Engine

Debate Engine pull requests target `feature/debate-engine-v2-1` and remain limited to Debate Engine source, tests, migrations, scripts, package files, workflow and documentation. The Debate Engine-side guard rejects COO-owned paths. COO pull requests do not start the COO workflow unless they target the COO reference branch.

## Explicit CI integration exception

The only cross-application workflow exception is PR #245 from `fix/ci-debate-engine-branch-scope-20261202-0407`. It may modify only `.github/workflows/debate-engine-ci.yml` and the dedicated `debate-engine/test/debate-engine-ci-scope.test.ts` workflow-scope test. The COO guard verifies the exact PR number and exact head branch; it rejects every other Debate Engine source, test, migration, script or documentation path.

## Default-deny policy

For a COO pull request, shared server files, package manifests, lockfiles, Vercel configuration, Debate Engine routes/engine/evidence/providers/workspace code, and unclassified paths are denied. They require an explicit architecture decision and must not be silently treated as COO-owned.

The two CI workflows are branch-scoped. A skipped non-target workflow is not a passing validation for the other application.

No source files are moved and no Vercel project settings or Production deployments are changed by this guard.
