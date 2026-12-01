import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolveCooWorkspaceRole } from "../src/coo-permissions.js";

test("COO maturity API keeps workspace owner_id authoritative", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "owner-1", "viewer"), "owner");
  assert.equal(resolveCooWorkspaceRole("owner-1", "owner-1", "admin"), "owner");
});

test("COO maturity API denies forged Owner roles for non-owners", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "owner"), null);
});

test("COO maturity API preserves only valid non-owner roles", () => {
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "admin"), "admin");
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "editor"), "editor");
  assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", "viewer"), "viewer");
});

test("COO maturity API rejects malformed and unknown roles", () => {
  for (const role of [null, undefined, "", "OWNER", "superadmin", 4, {}, []]) {
    assert.equal(resolveCooWorkspaceRole("owner-1", "member-1", role), null);
  }
});

test("COO maturity API access path uses the fail-closed resolver", async () => {
  const source = await readFile(new URL("../src/coo-maturity-api.ts", import.meta.url), "utf8");
  assert.match(source, /resolveCooWorkspaceRole\(ws\[0\]\.owner_id,u\.id,m\[0\]\?\.role\)/);
  assert.doesNotMatch(source, /role:m\[0\]\.role/);
});
