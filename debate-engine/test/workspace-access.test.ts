import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { canManageWorkspaceRole, resolveWorkspaceRole } from "../src/workspace-store.js";

const source = readFileSync(fileURLToPath(new URL("../src/workspace-store.ts", import.meta.url)), "utf8");

test("Debate Engine workspace roles derive owner from the authoritative owner ID", () => {
  assert.equal(resolveWorkspaceRole("real-owner", "real-owner", "viewer"), "owner");
  assert.equal(resolveWorkspaceRole("real-owner", "member", "admin"), "admin");
  assert.equal(resolveWorkspaceRole("real-owner", "member", "editor"), "editor");
  assert.equal(resolveWorkspaceRole("real-owner", "member", "viewer"), "viewer");
});

test("a forged membership owner role cannot elevate a Debate Engine member", () => {
  assert.equal(resolveWorkspaceRole("real-owner", "member", "owner"), null);
  assert.equal(resolveWorkspaceRole(null, "member", "owner"), null);
});

test("malformed Debate Engine membership roles fail closed", () => {
  for (const role of [null, undefined, "", "superuser", {}, 4]) {
    assert.equal(resolveWorkspaceRole("real-owner", "member", role), null);
  }
});

test("workspace lookup, listing and member display all use the safe resolver", () => {
  assert.match(source, /resolveWorkspaceRole\(workspace\[0\]\.owner_id,userId,members\[0\]\?\.role\)/);
  assert.match(source, /resolveWorkspaceRole\(w\.owner_id,userId,membership\?\.role\)/);
  assert.match(source, /resolveWorkspaceRole\(access\.workspace\.owner_id,m\.user_id,m\.role\)/);
  assert.doesNotMatch(source, /role:w\.owner_id===userId\?"owner":\(memberships\.find/);
});

test("workspace persistence and admin-auth failures do not expose raw response bodies", () => {
  assert.match(source, /WORKSPACE_PERSISTENCE_FAILED/);
  assert.match(source, /WORKSPACE_AUTH_ADMIN_REQUEST_FAILED/);
  assert.doesNotMatch(source, /Supabase \$\{response\.status\}: \$\{text\}/);
  assert.doesNotMatch(source, /Supabase Auth \$\{response\.status\}: \$\{text\}/);
});

test("workspace role delegation prevents admins from granting or managing admin roles", () => {
  assert.equal(canManageWorkspaceRole("owner", "admin", "editor"), true);
  assert.equal(canManageWorkspaceRole("owner", "viewer", "admin"), true);
  assert.equal(canManageWorkspaceRole("owner", "owner", "viewer"), false);
  assert.equal(canManageWorkspaceRole("admin", "viewer", "editor"), true);
  assert.equal(canManageWorkspaceRole("admin", "editor", "viewer"), true);
  assert.equal(canManageWorkspaceRole("admin", "viewer", "admin"), false);
  assert.equal(canManageWorkspaceRole("admin", "admin", "viewer"), false);
  assert.equal(canManageWorkspaceRole("admin", "admin"), false);
  assert.equal(canManageWorkspaceRole("editor", "viewer", "editor"), false);
  assert.equal(canManageWorkspaceRole("viewer", "editor"), false);
});

test("member add, update, removal and invitations enforce the same role policy", () => {
  const compact = source.replace(/\s+/g, "");
  assert.ok(compact.includes("canManageWorkspaceRole(access.role,currentRole,role)"));
  assert.ok(compact.includes("canManageWorkspaceRole(access.role,targetRole,role)"));
  assert.ok(compact.includes("canManageWorkspaceRole(access.role,targetRole)"));
  assert.ok(compact.includes("resolveWorkspaceRole(access.workspace.owner_id,targetId,target[0].role)"));
  const inviteSource = readFileSync(fileURLToPath(new URL("../src/v1-store.ts", import.meta.url)), "utf8").replace(/\s+/g, "");
  const serverSource = readFileSync(fileURLToPath(new URL("../src/server.ts", import.meta.url)), "utf8").replace(/\s+/g, "");
  assert.ok(inviteSource.includes("canManageWorkspaceRole(actorRole,role,role)"));
  assert.ok(serverSource.includes('inviteWorkspaceUser(wid,user.id,w.role,i.email,i.role??"viewer")'));
});
\ntest("workspace audit, auth-admin and invitation failures never expose raw response bodies", () => {\n  const source = readFileSync(fileURLToPath(new URL("../src/v1-store.ts", import.meta.url)), "utf8");\n  assert.match(source, /WORKSPACE_PERSISTENCE_FAILED/);\n  assert.match(source, /WORKSPACE_AUTH_ADMIN_REQUEST_FAILED/);\n  assert.match(source, /WORKSPACE_INVITATION_FAILED/);\n  assert.doesNotMatch(source, /Supabase \\${r\\.status}: \\${t}/);\n  assert.doesNotMatch(source, /Supabase Auth \\${r\\.status}: \\${t}/);\n});\n