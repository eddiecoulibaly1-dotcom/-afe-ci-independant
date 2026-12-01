import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolveCooWorkspaceRole } from "../src/coo-permissions.js";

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
