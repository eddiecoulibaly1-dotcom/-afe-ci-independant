import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as ts from "typescript";
import {
  COO_MUTATION_ROUTE_INVENTORY,
  COO_CORE_MUTATION_BRANCH_TOTAL
} from "../src/coo-governance-route-inventory.js";

const sourceCache = new Map<string, Promise<string>>();
const sourceUrl = (file: string) => new URL("../" + file.replace(/^debate-engine\//, ""), import.meta.url);
async function source(file: string): Promise<string> {
  if (!sourceCache.has(file)) sourceCache.set(file, readFile(sourceUrl(file), "utf8"));
  return sourceCache.get(file)!;
}
const compact = (value: string) => value.replace(/\s+/g, "");

function conditionSignature(signature: string): string | null {
  const value = signature.trim();
  if (value.startsWith("if")) {
    const open = value.indexOf("(");
    if (open < 0) return null;
    let depth = 0;
    for (let i = open; i < value.length; i++) {
      if (value[i] === "(") depth++;
      else if (value[i] === ")") {
        depth--;
        if (depth === 0) return value.slice(open + 1, i);
      }
    }
    return null;
  }
  const brace = value.indexOf("{");
  const candidate = brace >= 0 ? value.slice(0, brace) : value;
  if (/^(?:await\s+)?[\w.$]+\s*\(/.test(candidate) && !/[=!<>]|&&|\|\|/.test(candidate) && !candidate.includes(".includes")) return null;
  return candidate;
}

function collectIfs(file: ts.SourceFile): ts.IfStatement[] {
  const result: ts.IfStatement[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIfStatement(node)) result.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return result;
}
function matchesCondition(node: ts.IfStatement, signature: string): boolean {
  const condition = conditionSignature(signature);
  return condition !== null && compact(node.expression.getText()).includes(compact(condition));
}
function insideThen(node: ts.IfStatement, parent: ts.IfStatement): boolean {
  return node !== parent && node.getStart() >= parent.thenStatement.getStart() && node.getEnd() <= parent.thenStatement.getEnd();
}
function branchForRoute(file: ts.SourceFile, route: typeof COO_MUTATION_ROUTE_INVENTORY[number]): string | null {
  const all = collectIfs(file);
  const signatures = route.sourceSignatures;
  const first = signatures[0];
  const firstCondition = conditionSignature(first);
  let parents = firstCondition === null
    ? all.filter(node => compact(node.thenStatement.getText()).includes(compact(first)))
    : all.filter(node => matchesCondition(node, first));
  if (!parents.length) return null;
  const scored = parents.map(parent => {
    const score = signatures.slice(1).filter(signature => compact(parent.thenStatement.getText()).includes(compact(signature))).length;
    return { parent, score };
  }).sort((a, b) => b.score - a.score || a.parent.thenStatement.getText().length - b.parent.thenStatement.getText().length);
  let selected = scored[0].parent;
  for (const signature of signatures.slice(1)) {
    const condition = conditionSignature(signature);
    const nested = all.filter(node => insideThen(node, selected));
    if (condition !== null) {
      let candidates = nested.filter(node => matchesCondition(node, signature));
      if (signature.includes("{")) candidates = candidates.filter(node => compact(node.getText()).includes(compact(signature)));
      if (candidates.length) selected = candidates.sort((a, b) => a.thenStatement.getText().length - b.thenStatement.getText().length)[0];
      else if (!compact(selected.thenStatement.getText()).includes(compact(signature))) return null;
    } else {
      const candidates = nested.filter(node => compact(node.thenStatement.getText()).includes(compact(signature)));
      if (candidates.length) selected = candidates.sort((a, b) => a.thenStatement.getText().length - b.thenStatement.getText().length)[0];
      else if (!compact(selected.thenStatement.getText()).includes(compact(signature))) return null;
    }
  }
  return selected.thenStatement.getText();
}

type GuardHelper = { name: string; body: string };
function collectGuardHelpers(file: ts.SourceFile): GuardHelper[] {
  const helpers: GuardHelper[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) helpers.push({ name: node.name.text, body: node.body.getText() });
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const initializer = node.initializer;
      if ((ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) && initializer.body) {
        helpers.push({ name: node.name.text, body: initializer.body.getText() });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return helpers;
}
function guardIsDirectOrDelegated(branch: string, guard: string, guardFile: ts.SourceFile): boolean {
  if (compact(branch).includes(compact(guard))) return true;
  const helpers = collectGuardHelpers(guardFile).filter(helper => compact(helper.body).includes(compact(guard)));
  return helpers.some(helper => compact(branch).includes(helper.name + "("));
}

test("E14.62: every core COO mutation guard is bound to its route branch or an invoked guarded helper", async () => {
  const core = COO_MUTATION_ROUTE_INVENTORY.filter(route => route.scope === "core-route");
  assert.equal(core.length, COO_CORE_MUTATION_BRANCH_TOTAL);
  assert.equal(COO_CORE_MUTATION_BRANCH_TOTAL, 47);
  for (const route of core) {
    const sourceText = await source(route.sourceFile);
    const guardText = route.guardFile === route.sourceFile ? sourceText : await source(route.guardFile);
    const routeFile = ts.createSourceFile(route.sourceFile, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const guardFile = route.guardFile === route.sourceFile ? routeFile : ts.createSourceFile(route.guardFile, guardText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const branch = branchForRoute(routeFile, route);
    assert.ok(branch, route.id + " route branch could not be located from its source signatures");
    for (const guard of route.guardSignatures) {
      assert.ok(
        guardIsDirectOrDelegated(branch, guard, guardFile),
        route.id + " authorization guard is not bound to its route branch or an invoked guarded helper: " + guard
      );
    }
    for (const capability of route.capabilities ?? []) {
      const directPolicyUse = compact(sourceText).includes("." + capability);
      const independentReviewDelegation = capability === "independentReview"
        && compact(sourceText).includes("canPerformIndependentCooReview")
        && compact(await source("debate-engine/src/coo-permissions.ts")).includes(".independentReview");
      assert.ok(directPolicyUse || independentReviewDelegation, route.id + " does not reference its declared capability in the source module or shared reviewer helper: " + capability);
    }
  }
});

test("E14.62: decision-pack capability aliases have branch-local guards", async () => {
  const route = COO_MUTATION_ROUTE_INVENTORY.find(entry => entry.id === "decision.pack.create");
  assert.ok(route);
  const sourceText = await source(route.sourceFile);
  const routeFile = ts.createSourceFile(route.sourceFile, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const branch = branchForRoute(routeFile, route);
  assert.ok(branch);
  assert.ok(compact(branch).includes("if(!editor)"), "decision-pack create branch must reject non-editor roles locally");
  assert.ok(compact(sourceText).includes("cooGovernanceCapabilities(membership.role).manageDecisionPacks"), "editor alias must derive from the shared capability");
});
