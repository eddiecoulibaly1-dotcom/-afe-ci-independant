import test from "node:test";import assert from "node:assert/strict";import {readFile} from "node:fs/promises";
const apiUrl=new URL("../src/strategic-decision-api.ts",import.meta.url),uiUrl=new URL("../src/coo-decision-ui.ts",import.meta.url);
test("E12.6 bridge requires editor access, immutable DG approval and explicit authorization",async()=>{const source=await readFile(apiUrl,"utf8");assert.match(source,/Editor role required for E10 bridge/);assert.match(source,/buildE10BridgeProposals/);assert.match(source,/Immutable DG approval record required before execution authorization/);assert.match(source,/An integrated plan is required before execution authorization/);assert.match(source,/Integrated plan is locked after submission/);assert.match(source,/integratedPlanRevision/);assert.match(source,/Evidence-backed outcome evaluation and lessons required before closure/);assert.match(source,/At least one concrete lesson is required for outcome evaluation/);assert.match(source,/raced=await db/);});
test("E12.6 decision UI exposes plan validation and only draft bridge proposals",async()=>{const ui=await readFile(uiUrl,"utf8");assert.match(ui,/Enregistrer et valider le plan/);assert.ok(ui.includes("Créer / reprendre les propositions E10"));assert.ok(ui.includes("Enregistrer l’évaluation"));assert.match(ui,/saveEvaluation/);assert.match(ui,/Aucune mission n'a été dispatchée/);const start=ui.indexOf("<script>")+8,end=ui.indexOf("</script>",start),script=start>=8&&end>start?ui.slice(start,end):null;assert.ok(script,"decision UI script should be present");assert.doesNotThrow(()=>new Function(script),"decision UI script must parse");});

test("E12.8 decision UI surfaces governance, plan revision and outcome audit history safely",async()=>{const ui=await readFile(uiUrl,"utf8");assert.match(ui,/Traçabilité ·/);assert.match(ui,/decisionEvents\.map/);assert.match(ui,/planHistory\.map/);assert.match(ui,/outcomeEvidenceCount/);assert.match(ui,/esc\(e\.rationale\)/);assert.match(ui,/Aucun événement de gouvernance enregistré/);assert.match(ui,/Aucune révision de plan enregistrée/);const start=ui.indexOf("<script>")+8,end=ui.indexOf("</script>",start),script=start>=8&&end>start?ui.slice(start,end):null;assert.ok(script,"decision UI script should be present");assert.doesNotThrow(()=>new Function(script),"decision UI script must parse");});

test("E12.8 decision UI supports scenario authoring and read-only comparisons",async()=>{const ui=await readFile(uiUrl,"utf8");assert.match(ui,/id="scenarioSet"/);assert.match(ui,/scenarioSet,alternatives/);assert.match(ui,/scenarioHtml/);assert.match(ui,/scenarioComparison\.alternatives/);assert.match(ui,/averageImpact/);assert.match(ui,/Comparaison de scénarios/);const start=ui.indexOf("<script>")+8,end=ui.indexOf("</script>",start),script=start>=8&&end>start?ui.slice(start,end):null;assert.ok(script,"decision UI script should be present");assert.doesNotThrow(()=>new Function(script),"decision UI script must parse");});


test("E14.59: strategic decision routes use fail-closed workspace roles and owner-only final decisions", async () => {
  const source = await readFile(apiUrl, "utf8");
  assert.match(source, /resolveCooWorkspaceRole\(ws\[0\]\.owner_id,u\.id,m\[0\]\?\.role\)/);
  assert.match(source, /cooGovernanceCapabilities\(membership\.role\)\.manageDecisionPacks/);
  assert.match(source, /cooGovernanceCapabilities\(membership\.role\)\.approveFinalDecision/);
  assert.match(source, /Owner authority required/);
  assert.match(source, /Decision-pack editing role required for outcome evaluation/);
  assert.match(source, /const role=dg\?"DG":editor\?"editor":"viewer"/);
});
