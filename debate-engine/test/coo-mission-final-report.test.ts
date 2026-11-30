import test from "node:test";
import assert from "node:assert/strict";
import { buildCooMissionFinalReport } from "../src/coo-mission-final-report.js";

const baseMission = (extra: Record<string, unknown> = {}) => ({
  id: "m1", title: "Étude", objective: "Analyse avec livrables", status: "paused", department_name: "Finance", agent_name: "Agent A",
  created_at: "2026-11-30T08:00:00.000Z", updated_at: "2026-11-30T10:00:00.000Z",
  input_context: { acceptanceCriteria: ["Analyse et livrables détaillés de la mission"], cooTasks: [{ id: "t1", title: "Tâche 1" }] },
  result: { summary: "Synthèse substantielle et vérifiable.", analysis: "Analyse détaillée, argumentée, avec éléments observés.", deliverables: ["Analyse et livrables détaillés de la mission : tableau de résultats et constats vérifiables."], risks: ["Risque identifié."], assumptions: ["Hypothèse de départ."], next_steps: ["Recommandation d'action."], task_results: [{ taskId: "t1", status: "done", progressPercent: 100, deliverable: "Livrable de tâche détaillé et vérifiable.", summary: "Tâche accomplie." }] },
  ...extra
});
const taskRows = [{ id: "t1", title: "Tâche 1", status: "done", progress_percent: 100, updated_at: "2026-11-30T10:00:00Z" }];
const acceptedReview = { verdict: "accepted", qualityScore: 92, findings: [] };
const acceptedDecision = { status: "accepted", decidedBy: "dg", decidedAt: "2026-11-30T10:00:00Z" };
const submissionEventFor = (result:any) => ({ id: "submit-1", event_type: "mission.deliverables.submitted", created_at: "2026-11-30T10:00:00Z", payload: {
 summary: result.summary, analysis: result.analysis, deliverables: result.deliverables,
 taskDeliverables: (result.task_results??[]).map((item:any)=>({taskId:item.taskId,status:item.status,deliverable:item.deliverable,summary:item.summary})),
 risks: result.risks??[], assumptions: result.assumptions??[]
} });

test("mission final report has a distinct contract and is not a portfolio summary", () => {
  const report = buildCooMissionFinalReport({ mission: baseMission(), tasks: taskRows, events: [], independentReview: acceptedReview, humanDecision: acceptedDecision, traceId: "trace-1" });
  assert.equal(report.reportType, "mission_final_report");
  assert.equal(report.contract, "afe-coo-mission-final-report-v1");
  assert.equal(report.title, "Rapport final de mission — Étude");
  assert.equal(report.mission.traceId, "trace-1");
  assert.equal(report.executiveSummary, "Synthèse substantielle et vérifiable.");
  assert.equal(report.analysis.includes("Analyse détaillée"), true);
  assert.equal(report.deliverables.length, 1);
});
test("final report includes risks, assumptions, recommendations and task evidence", () => {
  const report = buildCooMissionFinalReport({ mission: baseMission(), tasks: taskRows, events: [], independentReview: acceptedReview, humanDecision: acceptedDecision });
  assert.deepEqual(report.risks, ["Risque identifié."]);
  assert.deepEqual(report.assumptions, ["Hypothèse de départ."]);
  assert.deepEqual(report.recommendations, ["Recommandation d'action."]);
  assert.equal(report.taskResults[0].taskId, "t1");
  assert.equal(report.taskResults[0].deliverable, "Livrable de tâche détaillé et vérifiable.");
});
test("missing expected task result makes completeness incomplete and blocks verified closure", () => {
  const mission = baseMission({ result: { summary: "Synthèse substantielle.", analysis: "Analyse détaillée suffisante.", deliverables: ["Livrable de mission vérifiable."], task_results: [] } });
  const report = buildCooMissionFinalReport({ mission, tasks: taskRows, events: [], independentReview: acceptedReview, humanDecision: acceptedDecision });
  assert.equal(report.completeness.missingTaskResultIds[0], "t1");
  assert.equal(report.completeness.closureVerified, false);
  assert.equal(report.status, "incomplete");
});
test("review accepted but no human decision is not verified", () => {
  const report = buildCooMissionFinalReport({ mission: baseMission(), tasks: taskRows, events: [], independentReview: acceptedReview, humanDecision: null });
  assert.equal(report.status, "reviewed");
  assert.equal(report.completeness.humanDecisionAccepted, false);
  assert.equal(report.completeness.closureVerified, false);
});
test("completed mission without accepted review or DG decision cannot be verified", () => {
  const report = buildCooMissionFinalReport({ mission: baseMission({ status: "completed" }), tasks: taskRows, events: [], independentReview: { verdict: "pending" }, humanDecision: null });
  assert.equal(report.status, "incomplete");
  assert.equal(report.completeness.closureVerified, false);
});
test("verified status requires completed mission, all expected tasks done, deliverables, review, DG decision and consistent submission provenance", () => {
  const result=baseMission({status:"completed"}).result;
  const report = buildCooMissionFinalReport({ mission: baseMission({ status: "completed" }), tasks: taskRows, events: [submissionEventFor(result)], independentReview: acceptedReview, humanDecision: acceptedDecision });
  assert.equal(report.status, "verified");
  assert.equal(report.completeness.closureVerified, true);
  assert.equal(report.provenance.verified,true);
});
test("task blocked or partial prevents verified status", () => {
  const tasks = [{ ...taskRows[0], status: "blocked", progress_percent: 40, blocked_reason: "Attente" }];
  const result = { ...baseMission({ status: "completed" }).result, task_results: [{ taskId: "t1", status: "blocked", progressPercent: 40, blockedReason: "Attente", deliverable: "Livrable partiel." }] };
  const report = buildCooMissionFinalReport({ mission: baseMission({ status: "completed", result }), tasks, events: [], independentReview: acceptedReview, humanDecision: acceptedDecision });
  assert.equal(report.completeness.allExpectedResultsDone, false);
  assert.equal(report.completeness.allOperationalTasksDone, false);
  assert.equal(report.completeness.closureVerified, false);
});
test("submission event provides risks, assumptions, next steps and source provenance if result lacks fields", () => {
  const mission = baseMission({ result: { summary: "Synthèse substantielle.", analysis: "Analyse détaillée.", deliverables: ["Livrable concret."], task_results: [] } });
  const event = { id: "e1", event_type: "mission.deliverables.submitted", created_at: "2026-11-30T10:00:00Z", payload: { risks: ["Risque event"], assumptions: ["Hypothèse event"], next_steps: ["Action event"], deliverables: ["Livrable event"] } };
  const report = buildCooMissionFinalReport({ mission, tasks: [], events: [event] });
  assert.deepEqual(report.risks, ["Risque event"]);
  assert.deepEqual(report.assumptions, ["Hypothèse event"]);
  assert.deepEqual(report.recommendations, ["Action event"]);
  assert.equal(report.provenance.submittedEventId, "e1");
});
test("legacy or empty mission yields not_started with explicit missing coverage", () => {
  const report = buildCooMissionFinalReport({ mission: baseMission({ result: null }), tasks: [], events: [] });
  assert.equal(report.status, "not_started");
  assert.equal(report.completeness.expectedTaskCount, 1);
  assert.equal(report.completeness.closureVerified, false);
});

test("completed legacy mission with no report is incomplete rather than not_started", () => {
  const report = buildCooMissionFinalReport({ mission: baseMission({ status: "completed", result: null }), tasks: [], events: [] });
  assert.equal(report.status, "incomplete");
  assert.equal(report.completeness.closureVerified, false);
});

test("final report exposes mandatory requirement mapping and blocks verified closure when criterion is missing", () => {
  const mission = baseMission({ status: "completed", input_context: { acceptanceCriteria: ["Plan financier détaillé et chiffré"], cooTasks: [{ id: "t1", title: "Tâche 1" }] } });
  const report = buildCooMissionFinalReport({ mission, tasks: taskRows, events: [], independentReview: acceptedReview, humanDecision: acceptedDecision });
  assert.equal(report.compliance.complete, false);
  assert.equal(report.compliance.missingMandatoryIds.length, 1);
  assert.equal(report.completeness.mandatoryRequirementsSatisfied, false);
  assert.equal(report.completeness.closureVerified, false);
  assert.equal(report.status, "incomplete");
});
test("objective fallback requirement can be satisfied by matching concrete deliverable", () => {
  const mission = baseMission({ status: "completed", input_context: { cooTasks: [{ id: "t1", title: "Tâche 1" }] }, objective: "Analyse des risques financiers" });
  const result = { ...mission.result, deliverables: ["Analyse des risques financiers détaillée et vérifiable." ] };
  const report = buildCooMissionFinalReport({ mission: { ...mission, result }, tasks: taskRows, events: [], independentReview: acceptedReview, humanDecision: acceptedDecision });
  assert.equal(report.compliance.status, "complete");
  assert.equal(report.completeness.mandatoryRequirementsSatisfied, true);
});

test("completed mission with accepted review and DG decision still blocks without submission event",()=>{
 const report=buildCooMissionFinalReport({mission:baseMission({status:"completed"}),tasks:taskRows,events:[],independentReview:acceptedReview,humanDecision:acceptedDecision});
 assert.equal(report.completeness.closureVerified,false);
 assert.ok(report.quality.blockingIssues.some((issue:any)=>issue.code==="submission_provenance_missing"));
 assert.equal(report.provenance.verified,false);
});
test("completed mission blocks when submitted payload differs from stored result",()=>{
 const result=baseMission({status:"completed"}).result;
 const event=submissionEventFor(result);
 event.payload.deliverables=["Un autre livrable transmis, différent du rapport enregistré."];
 event.payload.taskDeliverables[0].deliverable="Un livrable de tâche divergent et non identique.";
 const report=buildCooMissionFinalReport({mission:baseMission({status:"completed"}),tasks:taskRows,events:[event],independentReview:acceptedReview,humanDecision:acceptedDecision});
 assert.equal(report.completeness.closureVerified,false);
 assert.deepEqual(report.completeness.submissionConsistencyIssues,["deliverables","task_results"]);
 assert.ok(report.quality.blockingIssues.some((issue:any)=>issue.code==="submission_payload_mismatch"));
});
test("submitted event fallback remains supported when stored result omits deliverables",()=>{
 const mission=baseMission({status:"completed",result:{summary:"Synthèse substantielle.",analysis:"Analyse détaillée, argumentée et suffisamment longue pour la validation du rapport.",deliverables:[],task_results:[]}});
 const event={id:"e1",event_type:"mission.deliverables.submitted",created_at:"2026-11-30T10:00:00Z",payload:{summary:mission.result.summary,analysis:mission.result.analysis,deliverables:["Analyse et livrables détaillés de la mission : tableau de résultats concret et vérifiable."],taskDeliverables:[{taskId:"t1",status:"done",deliverable:"Analyse et livrables détaillés de la mission — tâche accomplie avec preuves.",summary:"Tâche accomplie."}],risks:["Risque"],assumptions:["Hypothèse"]}};
 const report=buildCooMissionFinalReport({mission,tasks:taskRows,events:[event],independentReview:acceptedReview,humanDecision:acceptedDecision});
 assert.equal(report.provenance.consistencyStatus,"consistent");
 assert.equal(report.provenance.verified,true);
 assert.equal(report.completeness.closureVerified,true);
});

test("completed report blocks when submission event omits mirrored deliverables",()=>{
 const result=baseMission({status:"completed"}).result;
 const event={id:"e2",event_type:"mission.deliverables.submitted",created_at:"2026-11-30T10:00:00Z",payload:{summary:result.summary,analysis:result.analysis,risks:result.risks,assumptions:result.assumptions}};
 const report=buildCooMissionFinalReport({mission:baseMission({status:"completed"}),tasks:taskRows,events:[event],independentReview:acceptedReview,humanDecision:acceptedDecision});
 assert.equal(report.completeness.closureVerified,false);
 assert.ok(report.completeness.submissionConsistencyIssues.includes("deliverables_missing_in_submission"));
 assert.ok(report.completeness.submissionConsistencyIssues.includes("task_results_missing_in_submission"));
 assert.ok(report.quality.blockingIssues.some((issue:any)=>issue.code==="submission_payload_mismatch"));
});
test("mission summary and analysis can fall back to submission payload for legacy result",()=>{
 const mission=baseMission({status:"completed",result:{deliverables:[],task_results:[]}});
 const event={id:"e3",event_type:"mission.deliverables.submitted",created_at:"2026-11-30T10:00:00Z",payload:{summary:"Synthèse substantielle provenant de la soumission.",analysis:"Analyse détaillée, argumentée et suffisamment longue depuis la soumission.",deliverables:["Analyse et livrables détaillés de la mission : tableau de résultats concret et vérifiable."],taskDeliverables:[{taskId:"t1",status:"done",deliverable:"Analyse et livrables détaillés de la mission — tâche accomplie avec preuves.",summary:"Tâche accomplie."}],risks:["Risque"],assumptions:["Hypothèse"]}};
 const report=buildCooMissionFinalReport({mission,tasks:taskRows,events:[event],independentReview:acceptedReview,humanDecision:acceptedDecision});
 assert.equal(report.executiveSummary,event.payload.summary);
 assert.equal(report.analysis,event.payload.analysis);
 assert.equal(report.completeness.closureVerified,true);
});
