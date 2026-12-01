import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assertCooRpcSchemaReady } from "../src/coo-platform.js";

const serverPath = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const server = readFileSync(serverPath, "utf8");

function withFakeConfigAndFetch(fakeFetch: typeof fetch, run: () => Promise<void>) {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.SUPABASE_URL;
  const previousSecret = process.env.SUPABASE_SECRET_KEY;
  const previousServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = "https://coo-readiness-test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-only-readiness-key";
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  globalThis.fetch = fakeFetch;
  return run().finally(() => {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = previousSecret;
    if (previousServiceRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = previousServiceRole;
  });
}

test("E13.68: readiness safely probes both atomic RPCs with validation-only payloads", async () => {
  const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
  await withFakeConfigAndFetch(async (input, init) => {
    const path = String(input).split("/rest/v1/")[1];
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    requests.push({ path, body });
    const message = path === "rpc/dispatch_coo_workstream_atomic"
      ? "Tasks array must contain 1..8 entries"
      : "Lease lost";
    return new Response(JSON.stringify({ code: "P0001", message }), { status: 400 });
  }, async () => {
    await assertCooRpcSchemaReady();
  });
  assert.deepEqual(requests.map(x => x.path), ["rpc/dispatch_coo_workstream_atomic", "rpc/apply_coo_task_results_atomic"]);
  assert.deepEqual(requests[0].body.p_tasks, []);
  assert.deepEqual(requests[1].body.p_task_results, []);
  assert.equal(requests[0].body.p_workspace_id, "00000000-0000-0000-0000-000000000000");
  assert.equal(requests[1].body.p_lease_token, "00000000-0000-0000-0000-000000000000");
});

test("E13.68: missing dispatch RPC schema-cache entry fails readiness", async () => {
  await withFakeConfigAndFetch(async () => new Response(JSON.stringify({
    code: "PGRST202", message: "Could not find the function public.dispatch_coo_workstream_atomic in the schema cache"
  }), { status: 404 }), async () => {
    await assert.rejects(assertCooRpcSchemaReady(), /COO RPC schema is not ready for rpc\/dispatch_coo_workstream_atomic/);
  });
});

test("E13.68: missing task-result RPC fails readiness after dispatch probe passes", async () => {
  await withFakeConfigAndFetch(async (input) => {
    const path = String(input);
    if (path.includes("dispatch_coo_workstream_atomic")) return new Response(JSON.stringify({ code: "P0001", message: "Tasks array must contain 1..8 entries" }), { status: 400 });
    return new Response(JSON.stringify({ code: "PGRST202", message: "Could not find apply_coo_task_results_atomic in schema cache" }), { status: 404 });
  }, async () => {
    await assert.rejects(assertCooRpcSchemaReady(), /COO RPC schema is not ready for rpc\/apply_coo_task_results_atomic/);
  });
});

test("E13.68: /coo/ready invokes RPC preflight and reports its readiness state", () => {
  assert.match(server, /path==="\/coo\/ready"[^}]*assertCooRpcSchemaReady/);
  assert.match(server, /cooRpc:"ready"/);
  assert.match(server, /cooRpc:"not_ready"/);
});
