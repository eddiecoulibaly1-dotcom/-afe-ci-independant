import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveCooWorkspaceRole } from "../src/coo-permissions.js";

const platform = readFileSync(fileURLToPath(new URL("../src/coo-platform.ts", import.meta.url)), "utf8");

test("COO platform access derives owner exclusively from the workspace owner ID", () => {
  assert.match(platform, /resolveCooWorkspaceRole\(ws\[0\]\.owner_id,\s*userId,\s*members\[0\]\?\.role\)/);
  assert.doesNotMatch(platform, /members\[0\]\?\.role as Role/);
});

test("forged membership owner role is rejected by the COO platform policy", () => {
  assert.equal(resolveCooWorkspaceRole("real-owner", "member", "owner"), null);
  assert.equal(resolveCooWorkspaceRole("real-owner", "real-owner", "viewer"), "owner");
});
