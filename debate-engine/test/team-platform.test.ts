import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const teamPlatformUrl = new URL("../src/team-platform.ts", import.meta.url);
import { canManageWorkspace } from "../src/team-platform.js";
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

test("E14.61: team-platform access and workspace listing are wired to the fail-closed resolver", async () => {
  const source = await readFile(teamPlatformUrl, "utf8");
  const compact = source.replace(/\\s+/g, "");
  assert.ok(compact.includes("resolveCooWorkspaceRole(w[0].owner_id,uid,m[0]?.role)"), "workspace access must resolve membership role against owner_id and user id");
  assert.ok(compact.includes("role:resolveCooWorkspaceRole(w.owner_id,a.id,ms.find(m=>m.workspace_id===w.id)?.role)??\"viewer\""), "workspace listing must not expose forged owner membership as owner");
});
