import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveWorkspaceRole } from "../src/workspace-store.js";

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
