import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveCooWorkspaceRole } from "../src/coo-permissions.js";
const maturity = readFileSync(fileURLToPath(new URL("../src/coo-maturity-api.ts", import.meta.url)), "utf8");
const dependencies = readFileSync(fileURLToPath(new URL("../src/coo-dependency-engine.ts", import.meta.url)), "utf8");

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

test("COO maturity and dependency APIs also use the authoritative workspace owner ID", () => {
  assert.match(maturity, /resolveCooWorkspaceRole\(ws\[0\]\.owner_id,u\.id,m\[0\]\?\.role\)/);
  assert.doesNotMatch(maturity, /role:m\[0\]\.role/);
  assert.match(dependencies, /resolveCooWorkspaceRole\(workspace\.owner_id, user\.id, rows\[0\]\?\.role\)/);
  assert.doesNotMatch(dependencies, /rows\[0\]\?\.role as Role/);
});

test("COO maturity and dependency persistence failures never expose raw response bodies", () => {
  assert.match(maturity, /COO_MATURITY_PERSISTENCE_FAILED/);
  assert.doesNotMatch(maturity, /raw\.slice\(0,250\)/);
  assert.match(dependencies, /COO_DEPENDENCY_PERSISTENCE_FAILED/);
  assert.doesNotMatch(dependencies, /raw\.slice\(0,500\)/);
});
