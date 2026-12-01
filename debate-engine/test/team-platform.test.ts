import test from "node:test";
import { Readable } from "node:stream";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const teamPlatformUrl = new URL("../src/team-platform.ts", import.meta.url);
import { canManageWorkspace, handleTeamRequest } from "../src/team-platform.js";
test("owner can manage non-owner roles but cannot replace owner via role editing",()=>{assert.equal(canManageWorkspace("owner","admin","editor"),true);assert.equal(canManageWorkspace("owner","owner","admin"),false);assert.equal(canManageWorkspace("owner","viewer","owner"),false);});
test("admin can manage only editor and viewer members",()=>{assert.equal(canManageWorkspace("admin","editor","viewer"),true);assert.equal(canManageWorkspace("admin","viewer","editor"),true);assert.equal(canManageWorkspace("admin","admin","viewer"),false);assert.equal(canManageWorkspace("admin","owner","viewer"),false);});
test("editor and viewer cannot manage membership",()=>{for(const role of ["editor","viewer"] as const){assert.equal(canManageWorkspace(role,"viewer","editor"),false);assert.equal(canManageWorkspace(role,"editor"),false);}});

import { isRole } from "../src/team-platform.js";
import { resolveCooWorkspaceRole } from "../src/coo-permissions.js";
test("unknown and malformed roles are rejected rather than treated as privileged",()=>{
  for(const role of ["custom_admin","superuser","",null,undefined,{},4]) assert.equal(isRole(role),false);
});
test("only the four explicit built-in roles are accepted by the baseline policy",()=>{
  for(const role of ["owner","admin","editor","viewer"]) assert.equal(isRole(role),true);
});

test("membership mutation policies are removed from direct authenticated Data API access",async()=>{
  const {readFile}=await import("node:fs/promises");
  const migration=await readFile(new URL("../supabase/migrations/20261105210000_team_membership_server_only.sql",import.meta.url),"utf8");
  assert.match(migration,/DROP POLICY IF EXISTS debate_workspace_members_admin_insert/i);
  assert.match(migration,/DROP POLICY IF EXISTS debate_workspace_members_admin_update/i);
  assert.match(migration,/DROP POLICY IF EXISTS debate_workspace_members_admin_delete/i);
});
test("workspace document bucket is private and constrained to 50 MB",async()=>{
  const {readFile}=await import("node:fs/promises");
  const migration=await readFile(new URL("../supabase/migrations/20261105213000_team_private_documents_bucket.sql",import.meta.url),"utf8");
  assert.match(migration,/afe-ci-team-documents/);
  assert.match(migration,/false/);
  assert.match(migration,/52428800/);
});

test("E14.57: member administration and custom role creation use shared governance capabilities", async () => {
  const source = await readFile(teamPlatformUrl, "utf8");
  assert.match(source, /canManageWorkspace[\s\S]*?cooGovernanceCapabilities\(actor\)\.manageMembers/);
  assert.match(source, /requireMemberManagement[\s\S]*?cooGovernanceCapabilities\(x\.role\)\.manageMembers/);
  assert.match(source, /async function invite[\s\S]*?requireMemberManagement/);
  assert.match(source, /async function memberRole[\s\S]*?requireMemberManagement/);
  assert.match(source, /async function removeMember[\s\S]*?requireMemberManagement/);
  assert.match(source, /p\[2\]===\"invitations\"&&m===\"GET\"\)\{await requireMemberManagement/);
  assert.match(source, /p\[2\]===\"invitations\"&&p\[3\]===\"revoke\"[\s\S]*?await requireMemberManagement/);
  assert.match(source, /roleCreate[\s\S]*?cooGovernanceCapabilities\(x\.role\)\.manageWorkspaceRoles/);
});


test("E14.61: team-platform membership access rejects a forged owner role", () => {
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "workspace-owner", "viewer"), "owner", "the workspace owner is authoritative");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "owner"), null, "membership-row owner cannot elevate a non-owner");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "admin"), "admin");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "editor"), "editor");
  assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", "viewer"), "viewer");
  for (const malformed of ["OWNER", "superadmin", "", null, undefined, {}, 4]) {
    assert.equal(resolveCooWorkspaceRole("workspace-owner", "member", malformed), null);
  }
});

test("E14.61/E14.69: team-platform access and workspace listing use fail-closed role resolution", async () => {
  const source = await readFile(teamPlatformUrl, "utf8");
  const compact = source.replace(/\s+/g, "");
  assert.ok(compact.includes("resolveCooWorkspaceRole(w[0].owner_id,uid,m[0]?.role)"), "workspace access must resolve membership role against owner_id and user id");
  assert.ok(compact.includes("resolveCooWorkspaceRole(w.owner_id,a.id,ms.find(m=>m.workspace_id===w.id)?.role)"), "workspace listing must resolve every membership role against owner_id");
  assert.ok(compact.includes("returnws.flatMap(w=>"), "invalid membership roles must be excluded from workspace listing");
  assert.ok(!compact.includes("role:resolveCooWorkspaceRole(w.owner_id,a.id,ms.find(m=>m.workspace_id===w.id)?.role)??\"viewer\""), "listing must not fallback to Viewer for an invalid membership");
});

async function withTeamEnv(run: () => Promise<void>) {
  const previousUrl = process.env.SUPABASE_URL;
  const previousKey = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_URL = "https://db.example.test";
  process.env.SUPABASE_SECRET_KEY = "test-secret";
  try { await run(); }
  finally {
    if (previousUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = previousKey;
  }
}
async function withTeamFetch(mock: typeof fetch, run: () => Promise<void>) {
  const previous = globalThis.fetch; globalThis.fetch = mock;
  try { await run(); } finally { globalThis.fetch = previous; }
}
function teamJson(value: unknown) { return new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } }); }
function teamResponse() { return { status: 0, body: "", writeHead(status: number) { this.status = status; }, end(body?: string) { this.body = body ?? ""; } } as unknown as import("node:http").ServerResponse; }

test("E14.69: forged Owner membership is omitted from team workspace list", async () => {
  await withTeamEnv(async () => {
    await withTeamFetch((async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("owner_id=")) return teamJson([]);
      if (url.pathname.endsWith("/debate_workspace_members")) return teamJson([{ workspace_id: "ws-1", role: "owner" }]);
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("id=in.")) return teamJson([{ id: "ws-1", name: "COO", owner_id: "real-owner" }]);
      if (url.pathname.endsWith("/debate_workspace_settings")) return teamJson([]);
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      assert.equal(await handleTeamRequest({ method: "GET" } as never, res, "/team/api/workspaces", { id: "member-1" }), true);
      assert.equal(res.status, 200);
      assert.deepEqual(JSON.parse((res as any).body), []);
    });
  });
});

test("E14.69: valid Admin membership remains listed and real Owner role has precedence", async () => {
  await withTeamEnv(async () => {
    await withTeamFetch((async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("owner_id=")) return teamJson([]);
      if (url.pathname.endsWith("/debate_workspace_members")) return teamJson([{ workspace_id: "ws-1", role: "admin" }]);
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("id=in.")) return teamJson([{ id: "ws-1", name: "COO", owner_id: "real-owner" }]);
      if (url.pathname.endsWith("/debate_workspace_settings")) return teamJson([]);
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      assert.equal(await handleTeamRequest({ method: "GET" } as never, res, "/team/api/workspaces", { id: "admin-1" }), true);
      assert.deepEqual(JSON.parse((res as any).body).map((w: any) => w.role), ["admin"]);
    });
  });
});

test("E14.69: actual workspace owner remains Owner even with lower membership row", async () => {
  await withTeamEnv(async () => {
    await withTeamFetch((async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("owner_id=")) return teamJson([{ id: "ws-1", name: "COO", owner_id: "real-owner" }]);
      if (url.pathname.endsWith("/debate_workspace_members")) return teamJson([{ workspace_id: "ws-1", role: "viewer" }]);
      if (url.pathname.endsWith("/debate_workspaces") && url.search.includes("id=in.")) return teamJson([{ id: "ws-1", name: "COO", owner_id: "real-owner" }]);
      if (url.pathname.endsWith("/debate_workspace_settings")) return teamJson([]);
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      assert.equal(await handleTeamRequest({ method: "GET" } as never, res, "/team/api/workspaces", { id: "real-owner" }), true);
      assert.deepEqual(JSON.parse((res as any).body).map((w: any) => w.role), ["owner"]);
    });
  });
});
function teamRequest(method: string, body?: unknown) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]) as any;
  req.method = method;
  return req;
}
const memberWorkspace = { id: "ws-1", name: "COO", owner_id: "owner-1" };
async function roleMutationFetch(mock: typeof fetch, run: () => Promise<void>) { return withTeamFetch(mock, run); }

test("E14.70: Admin cannot change another Admin membership", async () => {
  await withTeamEnv(async () => {
    let mutations = 0;
    await roleMutationFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) {
        const uid = url.searchParams.get("user_id")?.replace(/^eq\./, "");
        if (init?.method === "PATCH") mutations++;
        return teamJson([{ role: uid === "admin-1" ? "admin" : "admin" }]);
      }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("PATCH", { role: "editor" }) as never, res, "/team/api/workspaces/ws-1/members/admin-2", { id: "admin-1" });
      assert.equal(res.status, 403);
      assert.equal(mutations, 0);
    });
  });
});

test("E14.70: Owner cannot change the actual Owner membership row", async () => {
  await withTeamEnv(async () => {
    let mutations = 0;
    await roleMutationFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) { if (init?.method === "PATCH") mutations++; return teamJson([{ role: "owner" }]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("PATCH", { role: "viewer" }) as never, res, "/team/api/workspaces/ws-1/members/owner-1", { id: "owner-1" });
      assert.equal(res.status, 403);
      assert.equal(mutations, 0);
    });
  });
});

test("E14.70: Owner cannot assign the reserved Owner membership role", async () => {
  await withTeamEnv(async () => {
    let mutations = 0;
    await roleMutationFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) { if (init?.method === "PATCH") mutations++; return teamJson([{ role: "editor" }]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("PATCH", { role: "owner" }) as never, res, "/team/api/workspaces/ws-1/members/member-1", { id: "owner-1" });
      assert.equal(res.status, 403);
      assert.equal(mutations, 0);
    });
  });
});

test("E14.70: Admin can safely demote Editor to Viewer", async () => {
  await withTeamEnv(async () => {
    const mutations: string[] = [];
    await roleMutationFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) {
        const uid = url.searchParams.get("user_id")?.replace(/^eq\./, "");
        if (init?.method === "PATCH") { mutations.push("member-role"); return teamJson([]); }
        return teamJson([{ role: uid === "admin-1" ? "admin" : "editor" }]);
      }
      if (url.pathname.endsWith("/debate_workspace_audit")) { mutations.push("audit"); return teamJson([]); }
      if (url.pathname.endsWith("/notifications")) { mutations.push("notification"); return teamJson([]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("PATCH", { role: "viewer" }) as never, res, "/team/api/workspaces/ws-1/members/editor-1", { id: "admin-1" });
      assert.equal(res.status, 200);
      assert.deepEqual(mutations, ["member-role", "audit", "notification"]);
    });
  });
});
test("E14.71: Owner may invite Admin but invitation stores only a token hash", async () => {
  await withTeamEnv(async () => {
    let stored: any;
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_invites") && init?.method === "POST") {
        stored = JSON.parse(String(init.body));
        return teamJson([{ id: "invite-1", email: stored.email, role: stored.role, expires_at: stored.expires_at }]);
      }
      if (url.pathname.endsWith("/debate_workspace_invites")) return teamJson([]);
      if (url.pathname.endsWith("/auth/v1/admin/invite")) return teamJson({ id: "auth-user" });
      if (url.pathname.endsWith("/debate_workspace_audit")) return teamJson([]);
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST", { email: "new@example.test", role: "admin" }) as never, res, "/team/api/workspaces/ws-1/invitations", { id: "owner-1" });
      assert.equal(res.status, 201);
      assert.equal(stored.role, "admin");
      assert.match(stored.token_hash, /^[a-f0-9]{64}$/);
      assert.equal(JSON.parse((res as any).body).role, "admin");
      assert.equal("token" in JSON.parse((res as any).body), false);
    });
  });
});

test("E14.71: Owner cannot invite the reserved Owner role", async () => {
  await withTeamEnv(async () => {
    const paths: string[] = [];
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => { const url = new URL(String(input)); paths.push(url.pathname + " " + (init?.method ?? "GET")); if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]); throw new Error("Unexpected request " + url); }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST", { email: "new@example.test", role: "owner" }) as never, res, "/team/api/workspaces/ws-1/invitations", { id: "owner-1" });
      assert.equal(res.status, 403);
      assert.ok(!paths.some(p => p.includes("debate_workspace_invites") || p.includes("/auth/v1/admin/invite")), "invalid role must be rejected before invite persistence or Auth invite");
    });
  });
});

test("E14.71: Admin cannot invite another Admin", async () => {
  await withTeamEnv(async () => {
    const paths: string[] = [];
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => { const url = new URL(String(input)); paths.push(url.pathname + " " + (init?.method ?? "GET")); if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]); if (url.pathname.endsWith("/debate_workspace_members")) return teamJson([{ role: "admin" }]); throw new Error("Unexpected request " + url); }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST", { email: "new@example.test", role: "admin" }) as never, res, "/team/api/workspaces/ws-1/invitations", { id: "admin-1" });
      assert.equal(res.status, 403);
      assert.ok(!paths.some(p => p.includes("debate_workspace_invites") || p.includes("/auth/v1/admin/invite")), "Admin escalation must be rejected before invitation persistence or Auth invite");
    });
  });
});

test("E14.71: Admin may invite Editor, with server audit and invite mail", async () => {
  await withTeamEnv(async () => {
    const calls: string[] = [];
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) return teamJson([{ role: "admin" }]);
      if (url.pathname.endsWith("/debate_workspace_invites") && init?.method === "POST") { calls.push("insert"); const body = JSON.parse(String(init.body)); return teamJson([{ id: "invite-2", email: body.email, role: body.role, expires_at: body.expires_at }]); }
      if (url.pathname.endsWith("/debate_workspace_invites")) return teamJson([]);
      if (url.pathname.endsWith("/auth/v1/admin/invite")) { calls.push("mail"); return teamJson({ id: "auth-user" }); }
      if (url.pathname.endsWith("/debate_workspace_audit")) { calls.push("audit"); return teamJson([]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST", { email: "editor@example.test", role: "editor" }) as never, res, "/team/api/workspaces/ws-1/invitations", { id: "admin-1" });
      assert.equal(res.status, 201);
      assert.deepEqual(calls, ["insert", "mail", "audit"]);
    });
  });
});

test("E14.71: expired invite acceptance fails before membership mutation", async () => {
  await withTeamEnv(async () => {
    let writes = 0;
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspace_invites") && !init?.method) return teamJson([{ id: "invite-1", workspace_id: "ws-1", email: "user@example.test", role: "editor", expires_at: "2020-01-01T00:00:00.000Z" }]);
      if (url.pathname.endsWith("/debate_workspace_members")) { writes++; return teamJson([]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST") as never, res, "/team/api/invitations/invite-1/accept", { id: "user-1", email: "user@example.test" });
      assert.equal(res.status, 404);
      assert.equal(writes, 0);
    });
  });
});

test("E14.71: invite acceptance is email-bound and writes membership only after validation", async () => {
  await withTeamEnv(async () => {
    const calls: string[] = [];
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspace_invites") && !init?.method) return teamJson([{ id: "invite-1", workspace_id: "ws-1", email: "user@example.test", role: "editor", expires_at: new Date(Date.now()+3600000).toISOString() }]);
      if (url.pathname.endsWith("/debate_workspace_members") && init?.method === "POST") { calls.push("member"); assert.equal(JSON.parse(String(init.body)).role, "editor"); return teamJson([]); }
      if (url.pathname.endsWith("/debate_workspace_invites") && init?.method === "PATCH") { calls.push("accept"); assert.equal(JSON.parse(String(init.body)).accepted_by, "user-1"); return teamJson([]); }
      if (url.pathname.endsWith("/debate_workspace_audit")) { calls.push("audit"); return teamJson([]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST") as never, res, "/team/api/invitations/invite-1/accept", { id: "user-1", email: "user@example.test" });
      assert.equal(res.status, 200);
      assert.deepEqual(JSON.parse((res as any).body), { ok: true, workspaceId: "ws-1" });
      assert.deepEqual(calls, ["member", "accept", "audit"]);
    });
  });
});

test("E14.71: invite acceptance rejects an email mismatch", async () => {
  await withTeamEnv(async () => {
    let writes = 0;
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspace_invites")) return teamJson([]);
      if (url.pathname.endsWith("/debate_workspace_members")) { writes++; return teamJson([]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST") as never, res, "/team/api/invitations/invite-1/accept", { id: "other-user", email: "wrong@example.test" });
      assert.equal(res.status, 404);
      assert.equal(writes, 0);
    });
  });
});
test("E14.72: duplicate pending invitation is rejected before new invite or Auth mail", async () => {
  await withTeamEnv(async () => {
    const paths: string[] = [];
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input)); paths.push(url.pathname + " " + (init?.method ?? "GET"));
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_invites")) return teamJson([{ id: "existing", email: "duplicate@example.test", role: "viewer", expires_at: new Date(Date.now()+3600000).toISOString() }]);
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST", { email: " DUPLICATE@example.test ", role: "viewer" }) as never, res, "/team/api/workspaces/ws-1/invitations", { id: "owner-1" });
      assert.equal(res.status, 409);
      assert.ok(!paths.some(p => p.includes("debate_workspace_invites POST") || p.includes("/auth/v1/admin/invite")), "duplicate must not persist or resend invite");
    });
  });
});

test("E14.72: invitation revocation is workspace-scoped and audited", async () => {
  await withTeamEnv(async () => {
    let revokeQuery = ""; const calls: string[] = []; const paths: string[] = [];
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input)); paths.push(url.pathname + url.search);
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) return teamJson([{ role: "admin" }]);
      if (url.pathname.endsWith("/debate_workspace_invites") && init?.method === "PATCH") { revokeQuery = url.search; calls.push("revoke"); return teamJson([{ id: "invite-1" }]); }
      if (url.pathname.endsWith("/debate_workspace_audit")) { calls.push("audit"); return teamJson([]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST") as never, res, "/team/api/workspaces/ws-1/invitations/revoke/invite-1", { id: "admin-1" });
      assert.equal(res.status, 200, JSON.stringify({ paths, body: (res as any).body }));
      assert.ok(revokeQuery.includes("id=eq.invite-1") && revokeQuery.includes("workspace_id=eq.ws-1"), "revoke must scope invitation by id and workspace");
      assert.ok(revokeQuery.includes("accepted_at=is.null") && revokeQuery.includes("revoked_at=is.null"), "revoke must target pending invitations only");
      assert.deepEqual(calls, ["revoke", "audit"]);
    });
  });
});

test("E14.73: revocation rejects an accepted or already revoked invitation without audit", async () => {
  await withTeamEnv(async () => {
    let revokeQuery = ""; let audits = 0;
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspaces")) return teamJson([memberWorkspace]);
      if (url.pathname.endsWith("/debate_workspace_members")) return teamJson([{ role: "admin" }]);
      if (url.pathname.endsWith("/debate_workspace_invites") && init?.method === "PATCH") { revokeQuery = url.search; return teamJson([]); }
      if (url.pathname.endsWith("/debate_workspace_audit")) { audits++; return teamJson([]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST") as never, res, "/team/api/workspaces/ws-1/invitations/revoke/invite-1", { id: "admin-1" });
      assert.equal(res.status, 404);
      assert.ok(revokeQuery.includes("accepted_at=is.null") && revokeQuery.includes("revoked_at=is.null"));
      assert.equal(audits, 0, "failed revocation must not create a success audit event");
    });
  });
});

test("E14.72: revoked invitations cannot be accepted and cannot create membership", async () => {
  await withTeamEnv(async () => {
    let membershipWrites = 0; let inviteQuery = "";
    await withTeamFetch((async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/debate_workspace_invites")) { inviteQuery = url.search; return teamJson([]); }
      if (url.pathname.endsWith("/debate_workspace_members")) { membershipWrites++; return teamJson([]); }
      throw new Error("Unexpected request " + url);
    }) as typeof fetch, async () => {
      const res = teamResponse();
      await handleTeamRequest(teamRequest("POST") as never, res, "/team/api/invitations/invite-1/accept", { id: "user-1", email: "user@example.test" });
      assert.equal(res.status, 404);
      assert.ok(inviteQuery.includes("revoked_at=is.null"));
      assert.equal(membershipWrites, 0);
    });
  });
});