const APPROVED_INTEGRATION = {
  prNumber: "245",
  headRef: "fix/ci-debate-engine-branch-scope-20261202-0407",
  paths: [
    ".github/workflows/debate-engine-ci.yml",
    "debate-engine/test/debate-engine-ci-scope.test.ts"
  ]
};

function under(path, root) {
  return path.startsWith(root + "/");
}

function matchesNamedPath(path, root, prefixes) {
  if (!under(path, root)) return false;
  const relative = path.slice(root.length + 1).toLowerCase();
  return prefixes.some(prefix =>
    relative === prefix ||
    relative.startsWith(prefix + "/") ||
    relative.startsWith(prefix + "-") ||
    relative.startsWith(prefix + "_") ||
    relative.startsWith(prefix + ".")
  );
}

export function isCooOwnedPath(path) {
  if (path === ".github/workflows/afe-ci-agent-checks.yml") return true;
  if (path === "debate-engine/scripts/check-coo-pr-scope.mjs") return true;
  if (under(path, "docs/organization")) return true;

  const cooModules = [
    "coo",
    "organization",
    "autonomous-organization",
    "mission-coordination",
    "mission-dispatch",
    "mission-recovery",
    "mission-dependency",
    "autonomous-agents"
  ];
  if (matchesNamedPath(path, "debate-engine/src", cooModules)) return true;
  if (matchesNamedPath(path, "debate-engine/test", cooModules)) return true;
  if (matchesNamedPath(path, "debate-engine/docs", ["coo", "organization"])) return true;

  const migrationRoots = ["debate-engine/supabase/migrations", "supabase/migrations"];
  const migrationTokens = ["coo", "autonomous_organization", "autonomous-organization", "mission_coordination", "mission-coordination"];
  return migrationRoots.some(root => {
    if (!under(path, root)) return false;
    const filename = path.slice(root.length + 1).toLowerCase();
    return migrationTokens.some(token => filename.includes(token));
  });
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
      APPROVED_INTEGRATION.paths.includes(path);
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
  const changedPaths = readFileSync(pathFile, "utf8")
    .split("\n")
    .map(path => path.replaceAll("\r", ""))
    .filter(Boolean);
  const forbidden = findForbiddenCooPrPaths(baseBranch, changedPaths, { prNumber, headRef });
  if (forbidden.length) {
    console.error("COO PR scope violation: Debate Engine, shared or unclassified paths changed:");
    for (const path of forbidden) console.error(` - ${path}`);
    process.exit(1);
  }
  console.log(`COO PR scope check passed (${changedPaths.length} allowed path(s)).`);
}
