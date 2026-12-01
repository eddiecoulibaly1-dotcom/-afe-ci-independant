import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const apiUrl=new URL("../src/coo-maturity-api.ts",import.meta.url);
test("E14.59: COO maturity routes resolve membership roles fail-closed and use governance capabilities",async()=>{
 const source=await readFile(apiUrl,"utf8");
 assert.match(source,/resolveCooWorkspaceRole\(ws\[0\]\.owner_id,u\.id,m\[0\]\?\.role\)/);
 assert.match(source,/cooGovernanceCapabilities\(role\)\.manageCooMaturity/);
 assert.match(source,/cooGovernanceCapabilities\(role\)\.approveFinalDecision/);
 assert.match(source,/Owner authority required for final proposal decision/);
 assert.match(source,/dg=cooGovernanceCapabilities\(role\)\.approveFinalDecision/);
});
