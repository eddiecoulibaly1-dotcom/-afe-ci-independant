import test from "node:test";
import assert from "node:assert/strict";
import { addWorkspaceMember, getWorkspace, listWorkspaces } from "../src/workspace-store.js";

const workspace = { id: "ws-1", name: "COO", owner_id: "real-owner", created_at: "2026-01-01", updated_at: "2026-01-01" };

async function withEnv(run: () => Promise<void>) {
  const previousUrl = process.env.SUPABASE_URL;
  const previousKey = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_URL = "https://db.example.test";
  process.env.SUPABASE_SECRET_KEY = "test-server-key";
  try { await run(); }
  finally {
    if (previousUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = previousKey;
  }
}

async function withFetch(mock: typeof fetch, run: () => Promise<void>) {
  const previous = globalThis.fetch;
  globalThis.fetch = mock;
  try { await run(); } finally { globalThis.fetch = previous; }
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

test("E14.68: forged member Owner cannot manage workspace members", async () => {
  await withEnv(async () => {
    let calls = 0;
    await withFetch((async (input: URL | RequestInfo) => {
      calls++;
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return json([workspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) return json([{ role: "owner" }]);
      throw new Error("Unexpected Supabase request " + url);
    }) as typeof fetch, async () => {
      await assert.rejects(addWorkspaceMember("ws-1", "member-1", "new@example.test", "viewer"), /Droits insuffisants/);
      assert.equal(calls, 2, "authorization denial must happen before admin-user lookup or mutation");
    });
  });
});

test("E14.68: forged member Owner cannot read workspace details", async () => {
  await withEnv(async () => {
    await withFetch((async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return json([workspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) return json([{ role: "owner" }]);
      throw new Error("Unexpected Supabase request " + url);
    }) as typeof fetch, async () => {
      assert.equal(await getWorkspace("ws-1", "member-1"), null);
    });
  });
});

test("E14.68: invalid membership roles do not grant workspace listing access", async () => {
  await withEnv(async () => {
    await withFetch((async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("owner_id=")) return json([]);
      if (url.pathname.endsWith("/debate_workspace_members") && url.search.includes("user_id=")) return json([{ workspace_id: "ws-1", role: "owner" }]);
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("id=in.")) return json([workspace]);
      throw new Error("Unexpected Supabase request " + url);
    }) as typeof fetch, async () => {
      assert.deepEqual(await listWorkspaces("member-1"), []);
    });
  });
});

test("E14.68: real workspace owner takes precedence over a lower membership role", async () => {
  await withEnv(async () => {
    await withFetch((async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("owner_id=")) return json([workspace]);
      if (url.pathname.endsWith("/debate_workspace_members") && url.search.includes("user_id=")) return json([{ workspace_id: "ws-1", role: "viewer" }]);
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("id=in.")) return json([workspace]);
      throw new Error("Unexpected Supabase request " + url);
    }) as typeof fetch, async () => {
      const result = await listWorkspaces("real-owner");
      assert.equal(result[0]?.role, "owner");
    });
  });
});

test("E14.68: invalid membership Owner is displayed as viewer, never as owner", async () => {
  await withEnv(async () => {
    await withFetch((async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return json([workspace]);
      if (url.pathname.endsWith("/debate_workspace_members") && url.search.includes("user_id=")) return json([{ role: "owner" }]);
      if (url.pathname.endsWith("/debate_workspace_members") && url.search.includes("workspace_id=")) return json([{ user_id: "real-owner", role: "owner", created_at: "2026-01-01" }, { user_id: "member-1", role: "owner", created_at: "2026-01-02" }]);
      if (url.pathname.endsWith("/debate_profiles")) return json([]);
      throw new Error("Unexpected Supabase request " + url);
    }) as typeof fetch, async () => {
      const result = await getWorkspace("ws-1", "real-owner");
      assert.equal(result?.role, "owner");
      assert.equal(result?.members.find(m => m.user_id === "member-1")?.role, "viewer");
      assert.equal(result?.members.find(m => m.user_id === "real-owner")?.role, "owner");
    });
  });
});
