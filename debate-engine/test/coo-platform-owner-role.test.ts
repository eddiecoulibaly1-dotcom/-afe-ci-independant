import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolveCooWorkspaceRole } from "../src/coo-permissions.js";
import { handleCooRequest } from "../src/coo-platform.js";

test("COO platform keeps the persisted workspace owner authoritative", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "owner-1", "viewer"), "owner");
  assert.equal(resolveCooWorkspaceRole("owner-1", "owner-1", "admin"), "owner");
});

test("COO platform rejects forged Owner membership for a non-owner", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "owner"), null);
});

test("COO platform preserves only the allowed non-owner roles", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "admin"), "admin");
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "editor"), "editor");
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "viewer"), "viewer");
});

test("COO platform fails closed on malformed membership roles", () => {
  for (const role of [null, undefined, "", "OWNER", "superadmin", 4, {}, []]) {
    assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", role), null);
  }
});

test("COO platform access path uses the shared fail-closed resolver", async () => {
  const source = await readFile(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(source, /resolveCooWorkspaceRole\(ws\[0\]\.owner_id, userId, members\[0\]\?\.role\)/);
  assert.doesNotMatch(source, /members\[0\]\?\.role as Role/);
});

async function withCooPlatformDb(run: (paths: string[]) => Promise<void>) {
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

test("E14.74: forged Owner cannot read COO reconciliation or load mission data", async () => {
  await withCooPlatformDb(async (paths) => {
    const route = "/team/api/workspaces/ws-1/coo/reconciliation";
    const req = { method: "GET", url: route } as IncomingMessage;
    const state: { status?: number; body?: string } = {};
    const response = {
      writeHead(status: number) { state.status = status; return response; },
      end(body?: string) { state.body = body; return response; }
    } as unknown as ServerResponse;

    const handled = await handleCooRequest(req, response, route, { id: "member-1" } as never);

    assert.equal(handled, true);
    assert.equal(state.status, 403);
    assert.deepEqual(paths.map((path) => path.split("?")[0]), [
      "/rest/v1/debate_workspaces",
      "/rest/v1/debate_workspace_members"
    ]);
    assert.equal(paths.some((path) => /afe_coo_|afe_agent_|afe_operational_/.test(path)), false,
      "forged Owner must be rejected before reconciliation data is read");
  });
});
