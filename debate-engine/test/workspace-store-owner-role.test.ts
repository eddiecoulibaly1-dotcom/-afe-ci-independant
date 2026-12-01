import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolveDebateWorkspaceRole } from "../src/workspace-store.js";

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
  assert.match(source, /export async function listDebateShares\(debateId:string,userId:string\)\{if\(!\(await canEditDebate\(debateId,userId\)\)\)/);
  assert.match(source, /export async function shareDebate\(debateId:string,userId:string,email:string,permission:"viewer"\|"editor"\)\{if\(!\(await canEditDebate\(debateId,userId\)\)\)/);
  assert.match(source, /export async function removeDebateShare\(debateId:string,actorId:string,targetId:string\)\{if\(!\(await canEditDebate\(debateId,actorId\)\)\)/);
});
