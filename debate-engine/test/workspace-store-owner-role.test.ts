import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolveDebateWorkspaceRole, getWorkspace, listWorkspaces } from "../src/workspace-store.js";

test("the persisted workspace owner remains authoritative over membership role", () => {
  assert.equal(resolveDebateWorkspaceRole("owner-1", "owner-1", "viewer"), "owner");
  assert.equal(resolveDebateWorkspaceRole("owner-1", "owner-1", "admin"), "owner");
});

test("a non-owner cannot elevate to Owner through a forged membership row", () => {
  assert.equal(resolveDebateWorkspaceRole("owner-1", "member-1", "owner"), null);
});

test("valid non-owner workspace roles are preserved", () => {
  assert.equal(resolveDebateWorkspaceRole("owner-1", "member-1", "admin"), "admin");
  assert.equal(resolveDebateWorkspaceRole("owner-1", "member-1", "editor"), "editor");
  assert.equal(resolveDebateWorkspaceRole("owner-1", "member-1", "viewer"), "viewer");
});

test("unknown and malformed membership roles fail closed", () => {
  for (const role of [null, undefined, "", "superadmin", "OWNER", 4, {}, []]) {
    assert.equal(resolveDebateWorkspaceRole("owner-1", "member-1", role), null);
  }
});

test("workspace authorization, listing and member projection use the resolver", async () => {
  const source = await readFile(new URL("../src/workspace-store.ts", import.meta.url), "utf8");
  assert.match(source, /resolveDebateWorkspaceRole\(workspace\[0\]\.owner_id,userId,members\[0\]\?\.role\)/);
  assert.match(source, /return all\.flatMap\(w=>/);
  assert.match(source, /resolveDebateWorkspaceRole\(access\.workspace\.owner_id,m\.user_id,m\.role\)\?\?"viewer"/);
  assert.doesNotMatch(source, /role:w\.owner_id===userId\?"owner":\(memberships\.find/);
});

test("debate edit, workspace-move and share operations reuse fail-closed workspace authorization", async () => {
  const source = await readFile(new URL("../src/workspace-store.ts", import.meta.url), "utf8");
  assert.match(source, /if\(d\.workspace_id\)\{const access=await workspaceRole\(d\.workspace_id,userId\)/);
  assert.match(source, /if\(workspaceId\)\{const access=await workspaceRole\(workspaceId,userId\)/);
  assert.match(source, /export async function listDebateShares\([\s\S]*?canEditDebate\(debateId,userId\)/);
  assert.match(source, /export async function shareDebate\([\s\S]*?canEditDebate\(debateId,userId\)/);
  assert.match(source, /export async function removeDebateShare\([\s\S]*?canEditDebate\(debateId,actorId\)/);
});

async function withWorkspaceDb(run: (paths: string[]) => Promise<void>) {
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
      if (url.searchParams.has("owner_id")) {
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify([{
        id: "ws-1", name: "Workspace", owner_id: "owner-1",
        created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z"
      }]), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("/debate_workspace_members")) {
      return new Response(JSON.stringify([{
        workspace_id: "ws-1", user_id: "member-1", role: "owner",
        created_at: "2026-12-01T00:00:00.000Z"
      }]), { status: 200, headers: { "content-type": "application/json" } });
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

test("E2.1: getWorkspace denies forged Owner before loading member profiles", async () => {
  await withWorkspaceDb(async (paths) => {
    const workspace = await getWorkspace("ws-1", "member-1");
    assert.equal(workspace, null);
    assert.equal(paths.length, 2);
    assert.ok(paths[0].startsWith("/rest/v1/debate_workspaces?"));
    assert.ok(paths[1].startsWith("/rest/v1/debate_workspace_members?"));
    assert.equal(paths.some((path) => path.includes("/debate_profiles")), false);
  });
});

test("E2.1: listWorkspaces omits a workspace with a forged Owner membership", async () => {
  await withWorkspaceDb(async (paths) => {
    const workspaces = await listWorkspaces("member-1");
    assert.deepEqual(workspaces, []);
    assert.equal(paths.length, 3);
    assert.equal(paths.some((path) => path.includes("/debate_profiles")), false);
  });
});
