import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl = new URL("../supabase/migrations/20261201160000_debate_workspace_owner_authority_rls.sql", import.meta.url);
const rollbackUrl = new URL("../supabase/rollback/20261201160000_debate_workspace_owner_authority_rls.rollback.sql", import.meta.url);
const documentationUrl = new URL("../docs/security/debate-workspace-rls-owner-authority.md", import.meta.url);

function normalize(sql: string) {
  return sql.toLowerCase().replace(/\s+/g, " ");
}

function policyBlock(sql: string, name: string) {
  const normalized = normalize(sql);
  const start = normalized.indexOf("create policy " + name + " ");
  assert.notEqual(start, -1, "policy missing: " + name);
  const end = normalized.indexOf(";", start);
  assert.notEqual(end, -1, "policy terminator missing: " + name);
  return normalized.slice(start, end + 1);
}

test("Debate Engine RLS treats debate_workspaces.owner_id as the only workspace-owner proof", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  const select = policyBlock(sql, "debates_select_access");
  const update = policyBlock(sql, "debates_update_access");

  assert.match(select, /w\.owner_id = \(select auth\.uid\(\)\)/);
  assert.match(update, /w\.owner_id = \(select auth\.uid\(\)\)/);
  assert.match(update, /with check/);
  assert.match(update, /m\.role in \('admin','editor'\)/);
  assert.doesNotMatch(update, /m\.role in \('owner','admin','editor'\)/);
});

test("Debate Engine child-row read policies preserve workspace-owner access", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  for (const name of [
    "debate_rounds_select_access",
    "debate_events_select_access",
    "debate_hypotheses_select_access",
    "debate_evidence_select_access",
    "debate_decisions_select_access"
  ]) {
    const block = policyBlock(sql, name);
    assert.match(block, /w\.owner_id = \(select auth\.uid\(\)\)/, name + " must authorize the persisted workspace owner");
    assert.match(block, /m\.user_id = \(select auth\.uid\(\)\)/, name + " must preserve member read access");
  }
});

test("Debate Engine share-link policies reject forged Owner membership and validate updates on the new debate", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  for (const name of [
    "debate_share_links_owner_select",
    "debate_share_links_owner_insert",
    "debate_share_links_owner_update",
    "debate_share_links_owner_delete"
  ]) {
    const block = policyBlock(sql, name);
    assert.match(block, /w\.owner_id = \(select auth\.uid\(\)\)/, name + " must use workspace owner_id");
    assert.match(block, /m\.role in \('admin','editor'\)/, name + " must allow only non-owner admin/editor membership");
    assert.doesNotMatch(block, /m\.role in \('owner','admin','editor'\)/, name + " must not trust membership Owner");
  }
  assert.match(policyBlock(sql, "debate_share_links_owner_update"), /with check/);
});

test("Debate Engine RLS migration changes policies only and has a documented rollback", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  const rollback = await readFile(rollbackUrl, "utf8");
  const documentation = await readFile(documentationUrl, "utf8");

  const executableSql = sql.replace(/^\\s*--.*$/gm, "");
  assert.doesNotMatch(executableSql, /\\b(drop\\s+table|truncate(?:\\s+table)?|delete\\s+from|alter\\s+table)\\b/i);
  assert.match(rollback, /create policy debates_update_access/i);
  assert.match(rollback, /create policy debate_share_links_owner_update/i);
  assert.match(documentation, /ne pas appliquer/i);
  assert.match(documentation, /isolée|isolation/i);
});
