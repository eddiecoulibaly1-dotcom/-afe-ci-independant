const COO_OWNED_PATHS = [
  /^\\.github\\/workflows\\/afe-ci-agent-checks\\.yml$/i,
  /^debate-engine\\/src\\/(?:coo(?:\\/|[-_.])|organization(?:\\/|[-_.])|autonomous-organization(?:\\/|[-_.])|mission-(?:coordination|dispatch|recovery|dependency)(?:\\/|[-_.])|autonomous-agents\\/)/i,
  /^debate-engine\\/test\\/(?:coo(?:\\/|[-_.])|organization(?:\\/|[-_.])|autonomous-organization(?:\\/|[-_.])|mission-(?:coordination|dispatch|recovery|dependency)(?:\\/|[-_.])|autonomous-agents\\/)/i,
  /^debate-engine\\/docs\\/(?:coo[-_].*|organization(?:\\/|$))/i,
  /^docs\\/organization(?:\\/|$)/i,
  /^debate-engine\\/supabase\\/migrations\\/[^/]*(?:coo|autonomous[_-]organization|mission[_-]coordination)[^/]*\\.sql$/i,
  /^supabase\\/migrations\\/[^/]*(?:coo|autonomous[_-]organization|mission[_-]coordination)[^/]*\\.sql$/i,
  /^debate-engine\\/scripts\\/check-coo-pr-scope\\.mjs$/i,
];

const APPROVED_INTEGRATION = {
  prNumber: "245",
  headRef: "fix/ci-debate-engine-branch-scope-20261202-0407",
  path: ".github/workflows/debate-engine-ci.yml"
};

export function isCooOwnedPath(path) {
  return COO_OWNED_PATHS.some(pattern => pattern.test(path));
}

// The single integration exception is tied to PR #245 and its exact head branch.
// It permits only the Debate Engine workflow file, never Debate Engine application code.
export function findForbiddenCooPrPaths(baseBranch, changedPaths, context = {}) {
  if (baseBranch !== "feature/autonomous-organization-v1") return [];
  return changedPaths.filter(path => {
    if (isCooOwnedPath(path)) return false;
    const approvedIntegrationPath =
      context.prNumber === APPROVED_INTEGRATION.prNumber &&
      context.headRef === APPROVED_INTEGRATION.headRef &&
      path === APPROVED_INTEGRATION.path;
    return !approvedIntegrationPath;
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [baseBranch, pathFile, prNumber = "", headRef = ""] = process.argv.slice(2);
  if (!baseBranch || !pathFile) {
    console.error("Usage: node scripts/check-coo-pr-scope.mjs <base-branch> <changed-path-list-file> [pr-number] [head-ref]");
    process.exit(2);
  }
  const { readFileSync } = await import("node:fs");
  const changedPaths = readFileSync(pathFile, "utf8").split(/\\r?\\n/).filter(Boolean);
  const forbidden = findForbiddenCooPrPaths(baseBranch, changedPaths, { prNumber, headRef });
  if (forbidden.length) {
    console.error("COO PR scope violation: Debate Engine, shared or unclassified paths changed:");
    for (const path of forbidden) console.error(` - ${path}`);
    process.exit(1);
  }
  console.log(`COO PR scope check passed (${changedPaths.length} allowed path(s)).`);
}
