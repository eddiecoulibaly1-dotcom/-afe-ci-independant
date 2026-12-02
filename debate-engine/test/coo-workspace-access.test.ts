import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveCooWorkspaceRole } from "../src/coo-permissions.js";

const platform = readFileSync(fileURLToPath(new URL("../src/coo-platform.ts", import.meta.url)), "utf8");

test("COO platform resolves workspace membership through the authoritative owner ID", () => {
  assert.match(platform, /resolveCooWorkspaceRole\(ws\[0\]\.owner_id,\s*userId,\s*members\[0\]\?\.role\)/);
  assert.doesNotMatch(platform, /members\[0\]\?\.role as Role/);
});

test("a forged membership owner role cannot elevate a non-owner", () => {
  assert.equal(resolveCooWorkspaceRole("real-owner", "member", "owner"), null);
  assert.equal(resolveCooWorkspaceRole("real-owner", "member", "admin"), "admin");
  assert.equal(resolveCooWorkspaceRole("real-owner", "member", "editor"), "editor");
  assert.equal(resolveCooWorkspaceRole("real-owner", "member", "viewer"), "viewer");
  assert.equal(resolveCooWorkspaceRole("real-owner", "real-owner", "viewer"), "owner");
});

test("malformed membership roles fail closed", () => {
  for (const role of [null, undefined, "", "superuser", {}, 4]) {
    assert.equal(resolveCooWorkspaceRole("real-owner", "member", role), null);
  }
});
