const COO_OWNED_PATHS = [
  /^\.github\/workflows\/afe-ci-agent-checks\.yml$/i,
  /^debate-engine\/src\/(?:coo(?:\/|[-_.])|organization(?:\/|[-_.])|autonomous-organization(?:\/|[-_.])|mission-(?:coordination|dispatch|recovery|dependency)(?:\/|[-_.])|autonomous-agents\/)/i,
  /^debate-engine\/test\/(?:coo(?:\/|[-_.])|organization(?:\/|[-_.])|autonomous-organization(?:\/|[-_.])|mission-(?:coordination|dispatch|recovery|dependency)(?:\/|[-_.])|autonomous-agents\/)/i,
  /^debate-engine\/docs\/(?:coo[-_].*|organization(?:\/|$))/i,
  /^docs\/organization(?:\/|$)/i,
  /^debate-engine\/supabase\/migrations\/[^/]*(?:coo|autonomous[_-]organization|mission[_-]coordination)[^/]*\.sql$/i,
  /^supabase\/migrations\/[^/]*(?:coo|autonomous[_-]organization|mission[_-]coordination)[^/]*\.sql$/i,
  /^debate-engine\/scripts\/check-coo-pr-scope\.mjs$/i,
];

export function isCooOwnedPath(path) {
  return COO_OWNED_PATHS.some(pattern => pattern.test(path));
}

// Unknown, shared and Debate Engine-owned paths are denied by default.
// This makes changes to server/package/build files require an explicit boundary decision.
export function findForbiddenCooPrPaths(baseBranch, changedPaths) {
  if (baseBranch !== "feature/autonomous-organization-v1") return [];
  return changedPaths.filter(path => !isCooOwnedPath(path));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [baseBranch, pathFile] = process.argv.slice(2);
  if (!baseBranch || !pathFile) {
    console.error("Usage: node scripts/check-coo-pr-scope.mjs <base-branch> <changed-path-list-file>");
    process.exit(2);
  }
  const { readFileSync } = await import("node:fs");
  const changedPaths = readFileSync(pathFile, "utf8").split(/\r?\n/).filter(Boolean);
  const forbidden = findForbiddenCooPrPaths(baseBranch, changedPaths);
  if (forbidden.length) {
    console.error("COO PR scope violation: Debate Engine, shared or unclassified paths changed:");
    for (const path of forbidden) console.error(` - ${path}`);
    process.exit(1);
  }
  console.log(`COO PR scope check passed (${changedPaths.length} allowlisted path(s)).`);
}
