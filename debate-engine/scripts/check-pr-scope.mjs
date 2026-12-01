const COO_OWNED_PATHS = [
  /^\.github\/workflows\/(?:afe-ci-agent-checks|coo|autonomous-organization)[^/]*\.ya?ml$/i,
  /^debate-engine\/src\/(?:coo(?:\/.*|[-_.].*)?|organization(?:\/.*|[-_.].*)?|autonomous-organization(?:\/.*|[-_.].*)?|mission-(?:coordination|dispatch|recovery|dependency)(?:\/.*|[-_.].*)?)$/i,
  /^debate-engine\/test\/(?:coo(?:\/.*|[-_.].*)?|organization(?:\/.*|[-_.].*)?|autonomous-organization(?:\/.*|[-_.].*)?|mission-(?:coordination|dispatch|recovery|dependency)(?:\/.*|[-_.].*)?)$/i,
  /^debate-engine\/src\/coo-[^/]+\.ts$/i,
  /^debate-engine\/test\/coo-[^/]+\.test\.ts$/i,
  /^debate-engine\/supabase\/migrations\/[^/]*(?:coo|autonomous[_-]organization|mission[_-]coordination)[^/]*\.sql$/i,
  /^supabase\/migrations\/[^/]*(?:coo|autonomous[_-]organization|mission[_-]coordination)[^/]*\.sql$/i,
  /^docs\/organization(?:\/|$)/i,
  /^debate-engine\/docs\/organization(?:\/|$)/i,
  /^debate-engine\/docs\/coo(?:[-_\/]|$)/i,
  /^debate-engine\/src\/mission-coordination\.ts$/i,
  /^debate-engine\/test\/mission-coordination\.test\.ts$/i,
];

export function isCooOwnedPath(path) {
  return COO_OWNED_PATHS.some(pattern => pattern.test(path));
}

export function findForbiddenDebateEnginePaths(baseBranch, changedPaths) {
  if (baseBranch !== "feature/debate-engine-v2-1") return [];
  return changedPaths.filter(isCooOwnedPath);
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [baseBranch, pathFile] = process.argv.slice(2);
  if (!baseBranch || !pathFile) {
    console.error("Usage: node scripts/check-pr-scope.mjs <base-branch> <changed-path-list-file>");
    process.exit(2);
  }
  const { readFileSync } = await import("node:fs");
  const changedPaths = readFileSync(pathFile, "utf8").split(/\r?\n/).filter(Boolean);
  const forbidden = findForbiddenDebateEnginePaths(baseBranch, changedPaths);
  if (forbidden.length) {
    console.error("Debate Engine PR scope violation: COO-owned files changed:");
    for (const path of forbidden) console.error(` - ${path}`);
    process.exit(1);
  }
  console.log(`Debate Engine PR scope check passed (${changedPaths.length} changed path(s)).`);
}
