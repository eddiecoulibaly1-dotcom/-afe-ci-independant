import test from "node:test";
import assert from "node:assert/strict";
import { reviewMissionEvidence } from "../src/autonomous-agents/review.js";

const valid = {
  workspaceId: "workspace-a",
  missionId: "mission-a",
  submittingAgentId: "agent-executor",
  reviewerAgentId: "agent-reviewer",
  expectedTaskIds: ["task-1"],
  objective: "Évaluer les risques opérationnels et proposer des recommandations vérifiables.",
  acceptanceCriteria: ["Les risques sont classés", "Les recommandations sont priorisées"],
  result: {
    summary: "Synthèse opérationnelle des risques identifiés et des recommandations proposées.",
    analysis: "Les constats identifient les risques opérationnels, leurs causes et leurs impacts. L’analyse formule des recommandations priorisées et précise les limites ainsi que les prochaines étapes.",
    deliverables: ["Rapport documenté présentant les risques classés, les recommandations et les références vérifiables."],
    task_results: [{
      taskId: "task-1", status: "done" as const, progressPercent: 100,
      summary: "Tâche achevée avec éléments de preuve documentés.",
      deliverable: "Livrable de tâche détaillant les résultats concrets et les références vérifiables."
    }]
  }
};

test("independent reviewer accepts complete evidence but never authorizes closure", () => {
  const report = reviewMissionEvidence(valid, new Date("2026-11-08T12:00:00.000Z"));
  assert.equal(report.verdict, "accepted");
  assert.equal(report.closureEligible, false);
  assert.equal(report.reviewerAgentId, "agent-reviewer");
});

test("reviewer cannot certify its own submission", () => {
  assert.throws(() => reviewMissionEvidence({ ...valid, reviewerAgentId: "agent-executor" }), /distinct/);
});

test("missing task evidence blocks acceptance", () => {
  const report = reviewMissionEvidence({ ...valid, result: { ...valid.result, task_results: [] } });
  assert.equal(report.verdict, "rejected");
  assert.ok(report.findings.some(x => x.code === "TASK_RESULT_MISSING"));
});

test("incomplete tasks require revision and cannot be closed", () => {
  const report = reviewMissionEvidence({
    ...valid,
    result: { ...valid.result, task_results: [{ taskId: "task-1", status: "in_progress", progressPercent: 60 }] }
  });
  assert.equal(report.verdict, "revision_required");
  assert.equal(report.closureEligible, false);
});

test("cross-workspace data is not accepted as a review input without explicit workspace scope", () => {
  assert.throws(() => reviewMissionEvidence({ ...valid, workspaceId: "" }), /scope/);
});

test("qualitative review reports objective alignment, traceability and analytical depth", () => {
  const report = reviewMissionEvidence(valid, new Date("2026-11-08T12:00:00.000Z"));
  assert.equal(report.qualityChecks.length, 4);
  assert.ok(report.qualityChecks.some(x => x.criterion === "objective_alignment"));
  assert.ok(report.qualityChecks.some(x => x.criterion === "traceability"));
  assert.ok(report.qualityChecks.some(x => x.criterion === "analytical_depth"));
  assert.ok(report.qualityScore >= 0 && report.qualityScore <= 100);
  assert.equal(report.closureEligible, false);
});


test("quantitative mission without a deterministic calculation register is rejected",()=>{
 const report=reviewMissionEvidence({...valid,objective:"Étude de faisabilité financière, budget et rentabilité",result:{...valid.result,quantitative_checks:[]}});
 assert.equal(report.verdict,"rejected");
 assert.equal(report.quantitativeAudit.status,"incomplete");
 assert.ok(report.findings.some(x=>x.code==="QUANTITATIVE_AUDIT_INCOMPLETE"));
 assert.ok(report.qualityChecks.some(x=>x.criterion==="quantitative_integrity"&&!x.passed));
});
test("deterministic quantitative audit prevents accepting a fabricated result",()=>{
 const report=reviewMissionEvidence({...valid,objective:"Calculer un budget et une marge",result:{...valid.result,quantitative_checks:[{id:"margin-1",title:"Marge",operation:"margin_percent",inputs:[{name:"Revenue",value:10000,unit:"FCFA",evidenceStatus:"verified",sourceRef:"sales-source"},{name:"Cost",value:7500,unit:"FCFA",evidenceStatus:"verified",sourceRef:"cost-source"}],reportedResult:80,resultUnit:"%",tolerance:0.1}]}});
 assert.equal(report.verdict,"rejected");
 assert.equal(report.quantitativeAudit.status,"failed");
 assert.ok(report.findings.some(x=>x.code==="QUANTITATIVE_CALCULATION_INVALID"));
});
test("quantitative audit passes independently and never authorizes closure",()=>{
 const report=reviewMissionEvidence({...valid,objective:"Calculer le budget et les coûts",result:{...valid.result,summary:"Synthèse du budget et des coûts calculés.",analysis:"Analyse des faits, constats et hypothèses du calcul de budget. Les résultats et limites sont documentés.",deliverables:["Rapport de budget et de coûts calculés avec sources vérifiables et recommandations."],task_results:[{taskId:"task-1",status:"done",progressPercent:100,summary:"Calcul des coûts du budget.",deliverable:"Total des coûts du budget calculé et rapproché des sources."}],quantitative_checks:[{id:"total-1",title:"Total coûts",operation:"sum",inputs:[{name:"A",value:1000,unit:"FCFA",evidenceStatus:"verified",sourceRef:"cost-a"},{name:"B",value:2000,unit:"FCFA",evidenceStatus:"verified",sourceRef:"cost-b"}],reportedResult:3000,resultUnit:"FCFA"}]}});
 assert.equal(report.quantitativeAudit.status,"passed");
 assert.ok(report.qualityChecks.some(x=>x.criterion==="quantitative_integrity"&&x.passed));
 assert.equal(report.closureEligible,false);
});

test("review requests revision when evidence has no traceability or analytical structure", () => {
  const report = reviewMissionEvidence({
    ...valid,
    result: {
      ...valid.result,
      analysis: "Le travail est bon et les résultats sont satisfaisants selon notre appréciation.",
      deliverables: ["Un document final qui présente simplement le travail effectué sans références concrètes."]
    }
  });
  assert.equal(report.verdict, "revision_required");
  assert.ok(report.findings.some(x => x.code === "QUALITY_TRACEABILITY"));
  assert.ok(report.findings.some(x => x.code === "QUALITY_ANALYTICAL_DEPTH"));
});
