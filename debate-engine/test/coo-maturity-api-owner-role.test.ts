import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolveCooWorkspaceRole } from "../src/coo-permissions.js";
import { handleMaturityRequest } from "../src/coo-maturity-api.js";

test("COO maturity API keeps workspace owner_id authoritative", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "owner-1", "viewer"), "owner");
  assert.equal(resolveCooWorkspaceRole("owner-1", "owner-1", "admin"), "owner");
});

test("COO maturity API denies forged Owner roles for non-owners", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "owner"), null);
});

test("COO maturity API preserves only valid non-owner roles", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "admin"), "admin");
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "editor"), "editor");
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "viewer"), "viewer");
});

test("COO maturity API rejects malformed and unknown roles", () => {
  for (const role of [null, undefined, "", "OWNER", "superadmin", 4, {}, []]) {
    assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", role), null);
  }
});

test("COO maturity API access path uses the fail-closed resolver", async () => {
  const source = await readFile(new URL("../src/coo-maturity-api.ts", import.meta.url), "utf8");
  assert.match(source, /resolveCooWorkspaceRole\(ws\[0\]\.owner_id,u\.id,m\[0\]\?\.role\)/);
  assert.doesNotMatch(source, /role:m\[0\]\.role/);
});

async function withMaturityDb(run: (paths: string[]) => Promise<void>) {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.SUPABASE_URL;
  const previousSecret = process.env.SUPABASE_SECRET_KEY;
  const paths: string[] = [];
  process.env.SUPABASE_URL = "https://supabase.example.test";
  process.env.SUPABASE_SECRET_KEY = "test-only-secret";
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    paths.push(url.pathname + url.search);
    if (url.pathname.endsWith("/debate_workspaces")) {
      return new Response(JSON.stringify([{ id: "ws-1", owner_id: "owner-1" }]), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
    if (url.pathname.endsWith("/debate_workspace_members")) {
      return new Response(JSON.stringify([{ role: "owner" }]), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
    throw new Error("Unexpected database request: " + url.pathname + url.search);
  }) as typeof fetch;
  try {
    await run(paths);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = previousSecret;
  }
}

function maturityResponse() {
  const state: { status?: number; body?: string } = {};
  const response = {
    writeHead(status: number) { state.status = status; return response; },
    end(body?: string) { state.body = body; return response; }
  } as unknown as ServerResponse;
  return { response, state };
}

test("E14.75: forged Owner cannot read maturity data or trigger a write", async () => {
  await withMaturityDb(async (paths) => {
    const route = "/team/api/workspaces/ws-1/coo/maturity/proposals";
    const req = { method: "POST", url: route } as IncomingMessage;
    const { response, state } = maturityResponse();

    const handled = await handleMaturityRequest(req, response, route, { id: "member-1" });

    assert.equal(handled, true);
    assert.equal(state.status, 403);
    assert.deepEqual(paths.map((path) => path.split("?")[0]), [
      "/rest/v1/debate_workspaces",
      "/rest/v1/debate_workspace_members"
    ]);
    assert.equal(paths.some((path) => /afe_org_|afe_coo_/.test(path)), false,
      "forged Owner must be rejected before portfolio reads or maturity writes");
  });
});
