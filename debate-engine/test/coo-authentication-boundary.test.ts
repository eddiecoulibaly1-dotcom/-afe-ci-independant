import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as ts from "typescript";

const source = await readFile(new URL("../src/server.ts", import.meta.url), "utf8");
const compact = (text: string) => text.replace(/\\s+/g, "");
const ast = ts.createSourceFile("server.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function dispatchStatements(): ts.Statement[] {
  const handler = ast.statements.find(
    (node): node is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(node) && node.name?.text === "handler"
  );
  assert.ok(handler?.body, "HTTP handler declaration must exist");
  const guarded = handler.body.statements.find(ts.isTryStatement);
  assert.ok(guarded, "HTTP dispatch must remain inside the guarded try block");
  return [...guarded.tryBlock.statements];
}

const statements = dispatchStatements();
const textAt = (index: number) => index >= 0 ? compact(statements[index].getText()) : "";
function indexOf(fragment: string): number {
  return statements.findIndex((statement) => compact(statement.getText()).includes(compact(fragment)));
}
function requireRoute(fragment: string, label: string): number {
  const index = indexOf(fragment);
  assert.ok(index >= 0, label + " dispatch must be present");
  return index;
}

test("E14.64: authenticated API dispatch is behind a fail-closed authentication barrier", () => {
  const auth = requireRoute("authenticateRequest(req)", "authentication");
  const reject = requireRoute('send(res,401,{error:"Authenticationrequired"})', "401 rejection");
  const teamApi = requireRoute('path.startsWith("/team/api/")', "team API");

  assert.ok(auth < reject, "authentication must resolve before the unauthenticated response branch");
  assert.ok(reject < teamApi, "unauthenticated callers must be rejected before team API dispatch");
  const teamDispatch = textAt(teamApi);
  for (const handler of [
    "handleCooDependencyRequest",
    "handleStrategicDecisionRequest",
    "handleMaturityRequest",
    "handleCooRequest",
    "handleAutonomousAgentsRequest",
    "handleTeamRequest"
  ]) {
    assert.ok(teamDispatch.includes(handler + "("), "team API dispatch must include " + handler);
  }
});

test("E14.64: workspace and authenticated account/COO API surfaces stay after authentication", () => {
  const auth = requireRoute("authenticateRequest(req)", "authentication");
  const protectedRoutes = [
    'path.startsWith("/team/api/")',
    'path.startsWith("/decision-cases")',
    'path.startsWith("/market-prices")',
    'path==="/me"',
    'path==="/notifications"',
    'path==="/workspaces"',
    'path==="/debates"'
  ];
  for (const route of protectedRoutes) {
    const index = requireRoute(route, route);
    assert.ok(index > auth, route + " must remain after authenticateRequest");
  }
});

test("E14.64: explicit public auth-proxy endpoints are method-bounded and precede the auth barrier", () => {
  const auth = requireRoute("authenticateRequest(req)", "authentication");
  const configIndex = requireRoute('path==="/auth/config"', "public auth configuration");
  const sessionIndex = requireRoute('path==="/auth/session"', "auth session proxy");
  const configStatement = textAt(configIndex);
  const sessionStatement = textAt(sessionIndex);

  assert.ok(configIndex < auth && sessionIndex < auth, "only explicit auth-proxy routes may precede authentication");
  assert.ok(configStatement.includes('req.method==="GET"'), "auth configuration is GET-only");
  assert.ok(sessionStatement.includes('req.method==="POST"'), "auth session proxy is POST-only");
  assert.ok(sessionStatement.includes("publicAuthConfig()"), "auth session proxy must use public auth configuration");
  assert.ok(sessionStatement.includes("publishableKey"), "auth proxy must use the public key boundary");
});

test("E14.64: health, readiness, public pages and tokenized sharing are explicit public exceptions", () => {
  const auth = requireRoute("authenticateRequest(req)", "authentication");
  const exceptions = [
    'path==="/coo/health"',
    'path==="/coo/ready"',
    'path==="/health"',
    'path==="/ready"',
    'path==="/coo"',
    'path==="/team"',
    'path==="/share"',
    'path==="/api/share"'
  ];
  for (const route of exceptions) {
    const index = requireRoute(route, route);
    assert.ok(index < auth, route + " is expected to be an explicit public route");
  }
});

test("E14.64: internal work-triggering worker exceptions dispatch to separately guarded handlers", () => {
  const auth = requireRoute("authenticateRequest(req)", "authentication");
  const workers = [
    ['path==="/internal/agent-worker"', "handleAgentWorker"],
    ['path==="/internal/coo-report-worker"', "handleCooReportWorker"],
    ['path==="/internal/coo-dependency-worker"', "handleCooDependencyWorker"]
  ] as const;
  for (const [route, handler] of workers) {
    const index = requireRoute(route, route);
    const statement = textAt(index);
    assert.ok(index < auth, route + " must be dispatched to its internal guard before user auth");
    assert.ok(statement.includes(handler + "("), route + " must call " + handler);
  }
});
