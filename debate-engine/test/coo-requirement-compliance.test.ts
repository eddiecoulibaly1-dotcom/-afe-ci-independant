import test from "node:test";
import assert from "node:assert/strict";
import { buildCooRequirementCompliance, extractCooRequirements } from "../src/coo-requirement-compliance.js";

test("explicit acceptance criterion is satisfied only by a concrete mission deliverable", () => {
  const report=buildCooRequirementCompliance({acceptanceCriteria:["Tableau détaillé des coûts et marges"],deliverables:["Tableau détaillé des coûts et marges par cycle, avec chiffres et formules."],taskResults:[]});
  assert.equal(report.complete,true);
  assert.equal(report.requirements[0].status,"satisfied");
  assert.equal(report.requirements[0].evidence[0].source,"mission_deliverable");
});
test("task acceptance criteria map to the matching task evidence", () => {
  const report=buildCooRequirementCompliance({taskCriteria:[{taskId:"t1",taskTitle:"Budget",acceptanceCriteria:["Budget chiffré avec hypothèses et flux"]}],deliverables:[],taskResults:[{taskId:"t1",deliverable:"Budget chiffré avec hypothèses et flux de trésorerie détaillés"}]});
  assert.equal(report.complete,true);
  assert.equal(report.requirements[0].source,"task_acceptance_criterion");
  assert.equal(report.requirements[0].status,"satisfied");
  assert.equal(report.requirements[0].evidence[0].sourceId,"task:t1:deliverable");
});
test("analysis or summary alone is supporting evidence and cannot satisfy a mandatory requirement", () => {
  const report=buildCooRequirementCompliance({acceptanceCriteria:["Plan sanitaire et mesures de biosécurité"],deliverables:[],analysis:"Le plan sanitaire décrit des mesures de biosécurité et de prévention.",summary:"Plan sanitaire prévu."});
  assert.equal(report.complete,false);
  assert.equal(report.requirements[0].status,"partial");
  assert.equal(report.partialMandatoryIds.length,1);
});
test("missing mandatory criterion blocks completeness", () => {
  const report=buildCooRequirementCompliance({acceptanceCriteria:["Budget chiffré avec hypothèses","Calendrier de mise en œuvre détaillé"],deliverables:["Budget chiffré avec hypothèses et coûts détaillés"]});
  assert.equal(report.complete,false);
  assert.equal(report.missingMandatoryIds.length,1);
});
test("optional missing requirement does not block mandatory completion", () => {
  const report=buildCooRequirementCompliance({acceptanceCriteria:[{text:"Analyse détaillée des risques",mandatory:true},{text:"Illustration visuelle du projet",mandatory:false}],deliverables:["Analyse détaillée des risques opérationnels, financiers et techniques."]});
  assert.equal(report.complete,true);
  assert.equal(report.missingCount,1);
  assert.equal(report.missingMandatoryIds.length,0);
});
test("mission objective is used as fallback requirement when no explicit criteria exist", () => {
  const requirements=extractCooRequirements({objective:"Évaluer la rentabilité du projet sur cinq cycles"});
  assert.equal(requirements.length,1);
  assert.equal(requirements[0].source,"mission_objective");
});
test("no objective or acceptance criteria cannot be considered complete", () => {
  const report=buildCooRequirementCompliance({deliverables:["Un livrable existe mais aucune exigence n'est définie."]});
  assert.equal(report.status,"requirements_missing");
  assert.equal(report.complete,false);
});
test("duplicate criteria are consolidated by normalized text", () => {
  const requirements=extractCooRequirements({acceptanceCriteria:["Évaluer les risques financiers","ÉVALUER LES RISQUES FINANCIERS"],objective:""});
  assert.equal(requirements.length,1);
});
test("a criterion with insufficient token match remains missing", () => {
  const report=buildCooRequirementCompliance({acceptanceCriteria:["Étude détaillée des coûts de production"],deliverables:["Présentation générale du projet agricole."]});
  assert.equal(report.requirements[0].status,"missing");
});
test("partial task evidence is explicitly mapped and does not pass mandatory gate", () => {
  const report=buildCooRequirementCompliance({taskCriteria:[{taskId:"t2",acceptanceCriteria:["Plan de trésorerie détaillé et prévisionnel"]}],taskResults:[{taskId:"t2",summary:"Plan de trésorerie en cours.",deliverable:""}]});
  assert.equal(report.complete,false);
  assert.equal(report.requirements[0].status,"partial");
  assert.equal(report.requirements[0].evidence[0].sourceId,"task:t2:summary");
});
test("evidence references are stable and traceable to source locations", () => {
  const report=buildCooRequirementCompliance({acceptanceCriteria:["Mesures de sécurité et contrôle interne"],deliverables:["Mesures de sécurité et contrôle interne détaillées et vérifiables."]});
  assert.equal(report.requirements[0].evidence[0].sourceId,"deliverable:1");
  assert.equal(report.evidenceCount,1);
});
test("all mandatory requirements must be satisfied to complete", () => {
  const report=buildCooRequirementCompliance({acceptanceCriteria:["Analyse des risques","Plan d'action"],deliverables:["Analyse des risques détaillée et argumentée."]});
  assert.equal(report.status,"partial");
  assert.equal(report.complete,false);
});
