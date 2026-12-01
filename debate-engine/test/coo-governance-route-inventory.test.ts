import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  COO_MUTATION_ROUTE_INVENTORY,
  COO_MUTATION_BRANCH_COUNTS,
  COO_CORE_MUTATION_BRANCH_TOTAL,
  type CooGovernanceCapability
} from "../src/coo-governance-route-inventory.js";
import { cooGovernanceCapabilities } from "../src/coo-permissions.js";

const sourceUrl = (file: string) => new URL("../" + file.replace(/^debate-engine\//, ""), import.meta.url);
const sourceCache = new Map<string, Promise<string>>();
async function source(file: string): Promise<string> {
  if (!sourceCache.has(file)) sourceCache.set(file, readFile(sourceUrl(file), "utf8"));
  return sourceCache.get(file)!;
}

const handlerRegions: Record<keyof typeof COO_MUTATION_BRANCH_COUNTS, { file: string; start: string; end?: string }> = {
  "coo-platform": {
    file: "debate-engine/src/coo-platform.ts",
    start: "export async function handleCooRequest",
    end: "export async function handleCooReportWorker"
  },
  agents: { file: "debate-engine/src/autonomous-agents/platform.ts", start: "export async function handleAutonomousAgentsRequest" },
  dependencies: {
    file: "debate-engine/src/coo-dependency-engine.ts",
    start: "export async function handleCooDependencyRequest",
    end: "export async function handleCooDependencyWorker"
  },
  maturity: { file: "debate-engine/src/coo-maturity-api.ts", start: "export async function handleMaturityRequest" },
  decisions: { file: "debate-engine/src/strategic-decision-api.ts", start: "export async function handleStrategicDecisionRequest" }
};

function countMutationBranches(region: string): number {
  const directMethod = /\b(?:method|m)\s*===\s*["'](?:POST|PATCH|PUT|DELETE)["']/;
  const mixedPost = /\[\s*["']GET["']\s*,\s*["']POST["']\s*\]\.includes\((?:method|m)\s*\)/;
  return region.split("\n").filter(line => /\bif\s*\(/.test(line) && (directMethod.test(line) || mixedPost.test(line))).length;
}

async function countHandlerBranches(module: keyof typeof COO_MUTATION_BRANCH_COUNTS): Promise<number> {
  const config = handlerRegions[module];
  const code = await source(config.file);
  const start = code.indexOf(config.start);
  assert.ok(start >= 0, "handler start marker missing: " + config.start);
  const end = config.end ? code.indexOf(config.end, start + config.start.length) : -1;
  const region = code.slice(start, end >= 0 ? end : undefined);
  return countMutationBranches(region);
}

test("E14.60: route inventory IDs and method/path pairs are unique and policy metadata is explicit", () => {
  const ids = COO_MUTATION_ROUTE_INVENTORY.map(route => route.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate route inventory id");
  const methodPaths = COO_MUTATION_ROUTE_INVENTORY.map(route => route.method + " " + route.route);
  assert.equal(new Set(methodPaths).size, methodPaths.length, "duplicate method/path entry");
  for (const route of COO_MUTATION_ROUTE_INVENTORY) {
    assert.ok(route.id.trim(), "route id is required");
    assert.ok(route.route.startsWith("/"), route.id + " must use an absolute route");
    assert.ok(route.sourceSignatures.length > 0, route.id + " must include a route source signature");
    assert.ok(route.guardSignatures.length > 0, route.id + " must include an authorization/runtime guard signature");
    if (route.gate === "minimum-role" || route.gate === "workspace-owner") assert.ok(route.minimumRole, route.id + " must document its minimum role");
    if (route.gate === "capability" || route.gate === "mixed-capability" || route.gate === "independent-review") assert.ok(route.capabilities?.length, route.id + " must name required capabilities");
  }
});

test("E14.60: inventory capability names exist in the shared fail-closed matrix", () => {
  const known = new Set(Object.keys(cooGovernanceCapabilities("owner")));
  for (const route of COO_MUTATION_ROUTE_INVENTORY) {
    for (const capability of route.capabilities ?? []) {
      assert.ok(known.has(capability), route.id + " references unknown capability " + capability);
    }
  }
  const owner = cooGovernanceCapabilities("owner");
  const nonOwnerRoles = ["admin", "editor", "viewer", null] as const;
  for (const capability of ["approveFinalDecision", "approveAgentActions", "executeWorker", "recoverExpiredLeases", "completeArchive", "approveDependency", "acceptDeliverable", "manageCooSettings", "manageWorkspaceRoles"] as CooGovernanceCapability[]) {
    assert.equal(owner[capability], true, "Owner should retain " + capability);
    for (const role of nonOwnerRoles) assert.equal(cooGovernanceCapabilities(role)[capability], false, "non-owner must not receive " + capability);
  }
});

test("E14.60: all 47 core COO mutation branches are enumerated", async () => {
  assert.equal(COO_CORE_MUTATION_BRANCH_TOTAL, 47);
  const core = COO_MUTATION_ROUTE_INVENTORY.filter(route => route.scope === "core-route");
  assert.equal(core.length, COO_CORE_MUTATION_BRANCH_TOTAL);
  for (const [module, expected] of Object.entries(COO_MUTATION_BRANCH_COUNTS) as Array<[keyof typeof COO_MUTATION_BRANCH_COUNTS, number]>) {
    const catalogCount = core.filter(route => route.module === module).length;
    const sourceCount = await countHandlerBranches(module);
    assert.equal(catalogCount, expected, module + " inventory count");
    assert.equal(sourceCount, expected, module + " source mutation-branch count; add an inventory entry for new route branches");
  }
});

test("E14.60: every inventoried route branch and its guard remain present in source", async () => {
  for (const route of COO_MUTATION_ROUTE_INVENTORY) {
    const routeCode = await source(route.sourceFile);
    for (const signature of route.sourceSignatures) assert.ok(routeCode.includes(signature), route.id + " route signature missing: " + signature);
    const guardCode = await source(route.guardFile);
    for (const signature of route.guardSignatures) assert.ok(guardCode.includes(signature), route.id + " guard signature missing: " + signature);
  }
});

test("E14.60: shared workspace governance and internal worker surfaces are inventoried", () => {
  assert.equal(COO_MUTATION_ROUTE_INVENTORY.filter(route => route.scope === "workspace-governance").length, 10);
  assert.equal(COO_MUTATION_ROUTE_INVENTORY.filter(route => route.scope === "internal-worker").length, 6);
  assert.equal(COO_MUTATION_ROUTE_INVENTORY.length, 63);
  for (const route of COO_MUTATION_ROUTE_INVENTORY.filter(route => route.scope !== "core-route")) {
    assert.ok(route.notes.length > 10, route.id + " requires scope and guard explanation");
  }
});
