import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCooMissionReportQuality } from "../src/coo-mission-report-quality.js";

const good={
 summary:"Synthèse substantielle de la mission, constats et résultats vérifiables.",
 analysis:"Analyse détaillée, argumentée et documentée des constats, hypothèses et conclusions.",
 deliverables:["Rapport d'analyse détaillé avec résultats concrets et éléments vérifiables."],
 risks:["Risque identifié et décrit."],assumptions:["Hypothèse explicite."],recommendations:["Recommandation concrète."],
 expectedTaskIds:["t1"],taskResults:[{taskId:"t1",status:"done",progressPercent:100,deliverable:"Livrable de tâche détaillé, concret et vérifiable."}],
 operationalTasks:[{id:"t1",status:"done"}],complianceComplete:true,submissionEventPresent:true
};
test("clean mission report is ready for independent review, not auto-approved",()=>{
 const q=evaluateCooMissionReportQuality(good);
 assert.equal(q.status,"ready_for_review");assert.equal(q.readyForReview,true);assert.equal(q.blockingCount,0);assert.equal(q.warningCount,0);
});
test("short summary and analysis block quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,summary:"Trop court",analysis:"Trop court"});
 assert.ok(q.blockingIssues.some(x=>x.code==="summary_insufficient"));assert.ok(q.blockingIssues.some(x=>x.code==="analysis_insufficient"));
});
test("missing deliverables block quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,deliverables:[]});
 assert.ok(q.blockingIssues.some(x=>x.code==="deliverables_missing"));
});
test("short deliverable blocks quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,deliverables:["OK"]});
 assert.ok(q.blockingIssues.some(x=>x.code==="deliverable_too_short"));
});
test("duplicate deliverables block quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,deliverables:[good.deliverables[0],good.deliverables[0]]});
 assert.ok(q.blockingIssues.some(x=>x.code==="duplicate_deliverables"));
});
test("missing expected task results block quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,taskResults:[]});
 assert.ok(q.blockingIssues.some(x=>x.code==="task_results_missing"));
});
test("duplicate and empty task result IDs block quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,taskResults:[good.taskResults[0],good.taskResults[0],{taskId:"",status:"done"}]});
 assert.ok(q.blockingIssues.some(x=>x.code==="task_result_duplicate"));
});
test("unexpected task results block quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,taskResults:[...good.taskResults,{taskId:"x",status:"done",progressPercent:100,deliverable:"Livrable concret pour tâche non attendue."}]});
 assert.ok(q.blockingIssues.some(x=>x.code==="task_results_unexpected"));
});
test("done task at less than 100 percent blocks quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,taskResults:[{...good.taskResults[0],progressPercent:90}]});
 assert.ok(q.blockingIssues.some(x=>x.code==="task_done_progress_mismatch"));
});
test("done task without concrete deliverable blocks quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,taskResults:[{...good.taskResults[0],deliverable:""}]});
 assert.ok(q.blockingIssues.some(x=>x.code==="task_done_deliverable_missing"));
});
test("task result and operational status disagreement blocks quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,operationalTasks:[{id:"t1",status:"in_progress"}]});
 assert.ok(q.blockingIssues.some(x=>x.code==="task_result_operational_mismatch"));
 const q2=evaluateCooMissionReportQuality({...good,taskResults:[{...good.taskResults[0],status:"in_progress"}]});
 assert.ok(q2.blockingIssues.some(x=>x.code==="task_operational_result_mismatch"));
});
test("unmet mandatory compliance blocks quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,complianceComplete:false});
 assert.ok(q.blockingIssues.some(x=>x.code==="mandatory_requirements_unmet"));
});
test("missing risk assumptions recommendations and provenance are warnings, not blockers",()=>{
 const q=evaluateCooMissionReportQuality({...good,risks:[],assumptions:[],recommendations:[],submissionEventPresent:false});
 assert.equal(q.blockingCount,0);assert.equal(q.warningCount,4);assert.equal(q.readyForReview,true);
});
test("no content returns not_started and expected tasks still block quality",()=>{
 const q=evaluateCooMissionReportQuality({expectedTaskIds:["t1"],taskResults:[],operationalTasks:[],complianceComplete:false});
 assert.equal(q.status,"not_started");assert.equal(q.readyForReview,false);assert.ok(q.blockingCount>0);
});
test("quality issues are explicit and do not auto-approve mission",()=>{
 const q=evaluateCooMissionReportQuality(good);
 assert.equal(q.note.includes("ne remplace pas la revue indépendante"),true);
 assert.equal(q.status,"ready_for_review");
});

test("placeholder mission deliverables block quality even when padded",()=>{
 const q=evaluateCooMissionReportQuality({...good,deliverables:["Rapport à compléter — TODO placeholder"]});
 assert.ok(q.blockingIssues.some(x=>x.code==="deliverable_placeholder"));
});
test("done task placeholder deliverable blocks quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,taskResults:[{...good.taskResults[0],deliverable:"À compléter"}]});
 assert.ok(q.blockingIssues.some(x=>x.code==="task_done_deliverable_placeholder"));
});
test("duplicate completed task deliverables block quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,expectedTaskIds:["t1","t2"],taskResults:[good.taskResults[0],{taskId:"t2",status:"done",progressPercent:100,deliverable:good.taskResults[0].deliverable}],operationalTasks:[{id:"t1",status:"done"},{id:"t2",status:"done"}]});
 assert.ok(q.blockingIssues.some(x=>x.code==="duplicate_task_deliverables"));
});
test("duplicate non-completed task deliverables warn without blocking",()=>{
 const q=evaluateCooMissionReportQuality({...good,expectedTaskIds:["t1","t2"],taskResults:[{taskId:"t1",status:"in_progress",progressPercent:50,deliverable:"Livrable commun de travail documenté."},{taskId:"t2",status:"todo",progressPercent:0,deliverable:"Livrable commun de travail documenté."}],operationalTasks:[{id:"t1",status:"in_progress"},{id:"t2",status:"todo"}],complianceComplete:true});
 assert.ok(q.warnings.some(x=>x.code==="duplicate_task_deliverables"));assert.equal(q.blockingIssues.some(x=>x.code==="duplicate_task_deliverables"),false);
});
test("normal substantive test report text is not treated as placeholder",()=>{
 const q=evaluateCooMissionReportQuality({...good,deliverables:["Rapport détaillé des tests de résistance avec résultats et conclusions."],taskResults:[{...good.taskResults[0],deliverable:"Rapport détaillé des tests de résistance avec résultats et conclusions."}]});
 assert.equal(q.blockingIssues.some(x=>x.code==="deliverable_placeholder"||x.code==="task_done_deliverable_placeholder"),false);
});

test("completed mission without submission provenance is blocked",()=>{
 const q=evaluateCooMissionReportQuality({...good,submissionEventPresent:false,missionCompleted:true});
 assert.ok(q.blockingIssues.some(x=>x.code==="submission_provenance_missing"));
});
test("submission payload divergence blocks completed mission quality",()=>{
 const q=evaluateCooMissionReportQuality({...good,submissionEventPresent:true,missionCompleted:true,submissionConsistencyIssues:["deliverables","task_results"]});
 assert.ok(q.blockingIssues.some(x=>x.code==="submission_payload_mismatch"));
});
test("active mission missing submission provenance remains a warning",()=>{
 const q=evaluateCooMissionReportQuality({...good,submissionEventPresent:false,missionCompleted:false});
 assert.equal(q.blockingIssues.some(x=>x.code==="submission_provenance_missing"),false);
 assert.ok(q.warnings.some(x=>x.code==="submission_provenance_missing"));
});
