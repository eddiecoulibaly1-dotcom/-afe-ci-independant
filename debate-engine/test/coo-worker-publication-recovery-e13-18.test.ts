import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { verifyCommittedPublicationSnapshot } from "../src/autonomous-agents/publication-recovery.js";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");
const recovery = await readFile(new URL("../src/autonomous-agents/publication-recovery.ts", import.meta.url), "utf8");
const publicationMigration = await readFile(new URL("../supabase/migrations/20261129052847_afe_ci_coo_atomic_result_publication_e13_15.sql", import.meta.url), "utf8");
const taskDispatchMigration = await readFile(new URL("../supabase/migrations/20261126100000_coo_orchestration_atomicity_and_resume.sql", import.meta.url), "utf8");
const taskMetadataMigration = await readFile(new URL("../supabase/migrations/20261129132100_coo_task_metadata_reconciliation_e13_46.sql", import.meta.url), "utf8");
const taskMetadataRollback = await readFile(new URL("../supabase/rollback/20261129132100_coo_task_metadata_reconciliation_e13_46.sql", import.meta.url), "utf8");
const dispatchReplayMetadataMigration = await readFile(new URL("../supabase/migrations/20261129133400_coo_dispatch_replay_metadata_integrity_e13_47.sql", import.meta.url), "utf8");
const dispatchReplayMetadataRollback = await readFile(new URL("../supabase/rollback/20261129133400_coo_dispatch_replay_metadata_integrity_e13_47.sql", import.meta.url), "utf8");
const taskCatalogIdempotencyMigration = await readFile(new URL("../supabase/migrations/20261129133800_coo_dispatch_task_catalog_idempotency_e13_48.sql", import.meta.url), "utf8");
const taskCatalogIdempotencyRollback = await readFile(new URL("../supabase/rollback/20261129133800_coo_dispatch_task_catalog_idempotency_e13_48.sql", import.meta.url), "utf8");
const taskKeyValidationMigration = await readFile(new URL("../supabase/migrations/20261129134200_coo_dispatch_task_key_validation_e13_49.sql", import.meta.url), "utf8");
const taskKeyValidationRollback = await readFile(new URL("../supabase/rollback/20261129134200_coo_dispatch_task_key_validation_e13_49.sql", import.meta.url), "utf8");
const strictTaskFieldsMigration = await readFile(new URL("../supabase/migrations/20261129144700_coo_dispatch_strict_task_fields_e13_50.sql", import.meta.url), "utf8");
const strictTaskFieldsRollback = await readFile(new URL("../supabase/rollback/20261129144700_coo_dispatch_strict_task_fields_e13_50.sql", import.meta.url), "utf8");

const publishedAt = "2026-11-29T06:00:00.000Z";
const publicationId = "pub-018";
const missionId = "mission-018";
const workspaceId = "workspace-018";
const scope = { missionId, workspaceId, submittingAgentId: "executor-018" };
const semanticReviewFixture = {
  reviewerId:"system:semantic-review:openai:gpt-4.1-mini",reviewerProvider:"openai",reviewerModel:"gpt-4.1-mini",
  verdict:"accepted",findings:[{code:"TRACEABILITY",severity:"minor",message:"Citation verified in mission summary.",citations:[{sourceId:"mission.summary",quote:"Mission summary with verifiable content."}]}],
  citationsVerified:true,reviewedAt:publishedAt,closureEligible:false
};
const deterministicGateFixture = {
  workspaceId,missionId,submittingAgentId:"executor-018",reviewerAgentId:"system:independent-evidence-gate",
  verdict:"accepted",findings:[],reviewedAt:publishedAt,closureEligible:false,qualityScore:100,
  qualityChecks:[
    {criterion:"objective_alignment",passed:true,detail:"Objective coverage verified."},
    {criterion:"traceability",passed:true,detail:"Evidence traceability verified."},
    {criterion:"analytical_depth",passed:true,detail:"Analytical depth verified."}
  ]
};
const reviewReport = {
  workspaceId,missionId,submittingAgentId:"executor-018",verdict:"accepted",reviewerAgentId:semanticReviewFixture.reviewerId,
  findings:[{code:"AI_TRACEABILITY",severity:"minor",message:"Citation verified in mission summary.",citations:[{sourceId:"mission.summary",quote:"Mission summary with verifiable content."}]}],
  reviewedAt:publishedAt,qualityScore:deterministicGateFixture.qualityScore,qualityChecks:deterministicGateFixture.qualityChecks.map(x=>({...x})),
  semanticReview:semanticReviewFixture,closureEligible:false,deterministicGate:deterministicGateFixture
};
const commonResult = {"summary":"Mission summary with verifiable content.","analysis":"Detailed analysis with concrete reasoning and observations.","deliverables":["Concrete deliverable with verification details."],"risks":[],"next_steps":["Review mission evidence and request COO validation."],"assumptions":[]};
const completeTaskResults = [{"taskId":"task-1","status":"done","progressPercent":100,"blockedReason":"","summary":"Completed task summary.","deliverable":"Task 1 concrete output with evidence."}];
const partialTaskResults = [{"taskId":"task-1","status":"done","progressPercent":100,"blockedReason":"","summary":"Completed task summary.","deliverable":"Task 1 concrete output with evidence."},{"taskId":"task-2","status":"blocked","progressPercent":20,"blockedReason":"External prerequisite missing.","summary":"Task 2 partial summary.","deliverable":"Task 2 partial output."}];
const cloneFixture = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const event = (event_type: string, payload: Record<string, unknown> = {}, created_at = publishedAt) =>
  ({ mission_id: missionId, workspace_id: workspaceId, event_type, payload: { publicationId, ...cloneFixture(payload) }, created_at });
const deliverablesPayload = (result: any) => ({publicationId,summary:result.summary,analysis:result.analysis,deliverables:result.deliverables,taskDeliverables:result.task_results.map((x:any)=>({taskId:x.taskId,status:x.status,deliverable:x.deliverable,summary:x.summary})),risks:result.risks,assumptions:result.assumptions});
const reviewPayload = {...reviewReport,publicationId,reviewerType:"deterministic_independent_evidence_gate",semanticReviewerType:"independent_ai_semantic_reviewer",deterministicGate:reviewReport.deterministicGate};
const resultCompleteFixture = () => ({...commonResult,task_results:cloneFixture(completeTaskResults),publication_id:publicationId,blocked_task_count:0,coo_review:{status:'pending',closureEligible:false,independentReview:cloneFixture(reviewReport),submittedAt:publishedAt,publicationId}});
const resultPartialFixture = () => ({...commonResult,task_results:cloneFixture(partialTaskResults),publication_id:publicationId,execution_state:'partial',blocked_task_count:1,mission_progress_percent:60});
const completeMission = () => ({
  id: missionId, workspace_id: workspaceId, agent_id: "executor-018", department_id: "department-018", created_by: "user-018", updated_at: publishedAt, input_context: { cooTasks: [{ id: "task-1", title: "Task 1", taskKey: "task-key-1", priority: 3, dueAt: null }] }, status: "paused", lease_token: null, lease_expires_at: null, progress_percent: 100,
  blocked_reason: "Livrables soumis — validation indépendante et décision COO requises avant clôture.",
  result: {...commonResult,task_results:cloneFixture(completeTaskResults),publication_id:publicationId,blocked_task_count:0,coo_review:{status:"pending",closureEligible:false,independentReview:cloneFixture(reviewReport),submittedAt:publishedAt,publicationId}},
});
const completeEvents = () => [
  event("mission.deliverables.submitted", deliverablesPayload(resultCompleteFixture())),
  event("mission.evidence.reviewed", reviewPayload),
  event("mission.awaiting_coo_validation", {reviewStatus:"pending",closureEligible:false,atomic:true,deliverableCount:1,taskCount:1}),
];
const partialMission = () => ({
  id: missionId, workspace_id: workspaceId, agent_id: "executor-018", department_id: "department-018", created_by: "user-018", updated_at: publishedAt, input_context: { cooTasks: [{ id: "task-1", title: "Task 1", taskKey: "task-key-1" }, { id: "task-2", title: "Task 2", taskKey: "task-key-2", priority: 3, dueAt: null }] }, status: "paused", lease_token: null, lease_expires_at: null, progress_percent: 60,
  blocked_reason: "Blocages à traiter : Task 2",
  result: {...commonResult,task_results:cloneFixture(partialTaskResults),publication_id:publicationId,execution_state:"partial",blocked_task_count:1,mission_progress_percent:60},
});
const partialEvents = () => [
  event("mission.deliverables.submitted", deliverablesPayload(resultPartialFixture())),
  event("mission.evidence.reviewed", reviewPayload),
  event("coo.tasks.incomplete", { atomic:true, blockedCount:1, incompleteTasks:["Task 2"], progressPercent:60, reason:"Blocages à traiter : Task 2" }),
];
const operationalTaskRows = (mission: any) => (Array.isArray(mission.input_context?.cooTasks) ? mission.input_context.cooTasks : []).map((expectedTask: any) => {
  const task = (Array.isArray(mission.result?.task_results) ? mission.result.task_results : []).find((item: any) => item.taskId === expectedTask.id);
  return {
    id: expectedTask.id, workspace_id: mission.workspace_id, mission_id: mission.id,
    department_id: mission.department_id, assigned_agent_id: mission.agent_id, coo_task_key: expectedTask.taskKey ?? null, created_by: mission.created_by, created_at: publishedAt, priority: expectedTask.priority ?? 3, due_at: expectedTask.dueAt ?? null,
    title: expectedTask.title, description: expectedTask.description ?? "",
    status: task?.status ?? "in_progress", progress_percent: task?.progressPercent ?? 0,
    blocked_reason: task?.status === "blocked" ? task.blockedReason.slice(0, 3000) : null,
    completed_at: task?.status === "done" ? publishedAt : null,
    updated_at: publishedAt, completion_exception_reason: null,
    completion_evidence: task?.status === "done" ? {
      source: "coo_agent_result", workspaceId: mission.workspace_id, missionId: mission.id,
      taskId: task.taskId, publicationId: mission.result.publication_id, summary: task.summary,
      deliverable: task.deliverable, submittedAt: publishedAt,
    } : null,
  };
});
const verifyPublicationSnapshot = (mission: any, events: any[], rows: any[] = operationalTaskRows(mission)) =>
  verifyCommittedPublicationSnapshot(mission, events, scope, rows);

test("recovers a committed complete publication after a lost worker response", () => {
  assert.deepEqual(verifyPublicationSnapshot(completeMission(), completeEvents()), {
    complete: true, publicationId, blockedCount: 0, progressPercent: 100,
  });
});

test("recovers a committed partial publication with one correlated atomic incomplete event", () => {
  assert.deepEqual(verifyPublicationSnapshot(partialMission(), partialEvents()), {
    complete: false, publicationId, blockedCount: 1, progressPercent: 60,
  });
});

test("fails closed when publication did not commit or mission is still running", () => {
  const running = completeMission();
  running.status = "running";
  assert.equal(verifyPublicationSnapshot(running, completeEvents()), null);
});

test("fails closed when lease fencing fields are not cleared", () => {
  const activeToken = completeMission();
  activeToken.lease_token = "stale-token";
  assert.equal(verifyPublicationSnapshot(activeToken, completeEvents()), null);
  const activeExpiry = completeMission();
  activeExpiry.lease_expires_at = publishedAt;
  assert.equal(verifyPublicationSnapshot(activeExpiry, completeEvents()), null);
});

test("fails closed for missing publication ID", () => {
  const mission = completeMission();
  mission.result.publication_id = "";
  assert.equal(verifyPublicationSnapshot(mission, completeEvents()), null);
});

test("fails closed for duplicate deliverable or review events", () => {
  assert.equal(verifyPublicationSnapshot(completeMission(), [...completeEvents(), event("mission.deliverables.submitted")]), null);
  assert.equal(verifyPublicationSnapshot(completeMission(), [...completeEvents(), event("mission.evidence.reviewed")]), null);
});

test("fails closed when deliverable and review timestamps do not share the transaction stamp", () => {
  const events = completeEvents();
  events[1].created_at = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(completeMission(), events), null);
});

test("complete recovery requires exactly one handoff at the publication timestamp", () => {
  assert.equal(verifyPublicationSnapshot(completeMission(), completeEvents().slice(0, 2)), null);
  const duplicate = [...completeEvents(), event("mission.awaiting_coo_validation")];
  assert.equal(verifyPublicationSnapshot(completeMission(), duplicate), null);
  const mismatched = completeEvents();
  mismatched[2].created_at = "2026-11-29T06:00:02.000Z";
  assert.equal(verifyPublicationSnapshot(completeMission(), mismatched), null);
});

test("partial recovery rejects missing, non-atomic, or cross-publication incomplete-task evidence", () => {
  assert.equal(verifyPublicationSnapshot(partialMission(), partialEvents().slice(0, 2)), null);
  const nonAtomic = partialEvents();
  nonAtomic[2].payload.atomic = false;
  assert.equal(verifyPublicationSnapshot(partialMission(), nonAtomic), null);
  const crossPublication = partialEvents();
  crossPublication[2].payload.publicationId = "pub-other";
  assert.equal(verifyPublicationSnapshot(partialMission(), crossPublication), null);
});

test("partial recovery rejects any correlated COO handoff", () => {
  assert.equal(verifyPublicationSnapshot(partialMission(), [...partialEvents(), event("mission.awaiting_coo_validation")]), null);
});

test("recovery is deterministic and idempotent across repeated read-only checks", () => {
  const snapshot = completeMission();
  const events = completeEvents();
  const first = verifyPublicationSnapshot(snapshot, events);
  const second = verifyPublicationSnapshot(snapshot, events);
  assert.deepEqual(second, first);
  assert.equal(events.length, 3);
});

test("recovery rejects an event page over the 500-row safety ceiling", () => {
  const noisy = [...completeEvents(), ...Array.from({ length: 499 }, (_, i) => event("mission.deliverables.submitted", { publicationId: "historical-" + i }))];
  assert.equal(noisy.length, 502);
  assert.equal(verifyPublicationSnapshot(completeMission(), noisy), null);
});


test("recovery fails closed when mission or audit events are outside the expected workspace/mission scope", () => {
  const wrongMission = completeMission();
  wrongMission.id = "mission-other";
  assert.equal(verifyPublicationSnapshot(wrongMission, completeEvents()), null);
  const wrongWorkspace = completeMission();
  wrongWorkspace.workspace_id = "workspace-other";
  assert.equal(verifyPublicationSnapshot(wrongWorkspace, completeEvents()), null);
  const wrongEventMission = completeEvents();
  wrongEventMission[0].mission_id = "mission-other";
  assert.equal(verifyPublicationSnapshot(completeMission(), wrongEventMission), null);
  const wrongEventWorkspace = completeEvents();
  wrongEventWorkspace[1].workspace_id = "workspace-other";
  assert.equal(verifyPublicationSnapshot(completeMission(), wrongEventWorkspace), null);
});


test("recovery rejects deliverables event payload drift from committed mission result", () => {
  const mismatched = completeEvents();
  mismatched[0].payload.summary = "Contradictory summary";
  assert.equal(verifyPublicationSnapshot(completeMission(), mismatched), null);
  const mismatchedTasks = completeEvents();
  mismatchedTasks[0].payload.taskDeliverables[0].deliverable = "Different task output";
  assert.equal(verifyPublicationSnapshot(completeMission(), mismatchedTasks), null);
});

test("complete recovery rejects review or handoff evidence drift", () => {
  const mismatchedReview = completeEvents();
  mismatchedReview[1].payload.verdict = "rejected";
  assert.equal(verifyPublicationSnapshot(completeMission(), mismatchedReview), null);
  const mismatchedHandoff = completeEvents();
  mismatchedHandoff[2].payload.closureEligible = true;
  assert.equal(verifyPublicationSnapshot(completeMission(), mismatchedHandoff), null);
});

test("partial recovery rejects incomplete-task evidence inconsistent with committed task results", () => {
  const wrongBlockedCount = partialEvents();
  wrongBlockedCount[2].payload.blockedCount = 0;
  assert.equal(verifyPublicationSnapshot(partialMission(), wrongBlockedCount), null);
  const wrongProgress = partialEvents();
  wrongProgress[2].payload.progressPercent = 59;
  assert.equal(verifyPublicationSnapshot(partialMission(), wrongProgress), null);
  const wrongReason = partialEvents();
  wrongReason[2].payload.reason = "Different reason";
  assert.equal(verifyPublicationSnapshot(partialMission(), wrongReason), null);
  const wrongIncompleteList = partialEvents();
  wrongIncompleteList[2].payload.incompleteTasks = [];
  assert.equal(verifyPublicationSnapshot(partialMission(), wrongIncompleteList), null);
});


test("review recovery validates reviewer metadata and combined verdict semantics", () => {
  const wrongReviewer = completeEvents();
  wrongReviewer[1].payload.reviewerType = "unknown";
  assert.equal(verifyPublicationSnapshot(completeMission(), wrongReviewer), null);
  const wrongSemanticReviewer = completeEvents();
  wrongSemanticReviewer[1].payload.reviewerAgentId = "other-reviewer";
  assert.equal(verifyPublicationSnapshot(completeMission(), wrongSemanticReviewer), null);
  const contradictoryVerdict = completeEvents();
  contradictoryVerdict[1].payload.verdict = "rejected";
  assert.equal(verifyPublicationSnapshot(completeMission(), contradictoryVerdict), null);
});

test("complete recovery rejects result and handoff count/atomicity contradictions", () => {
  const wrongResult = completeMission();
  wrongResult.result.blocked_task_count = 1;
  assert.equal(verifyPublicationSnapshot(wrongResult, completeEvents()), null);
  const wrongPublication = completeMission();
  wrongPublication.result.coo_review.publicationId = "pub-other";
  assert.equal(verifyPublicationSnapshot(wrongPublication, completeEvents()), null);
  const nonAtomicHandoff = completeEvents();
  nonAtomicHandoff[2].payload.atomic = false;
  assert.equal(verifyPublicationSnapshot(completeMission(), nonAtomicHandoff), null);
  const wrongTaskCount = completeEvents();
  wrongTaskCount[2].payload.taskCount = 2;
  assert.equal(verifyPublicationSnapshot(completeMission(), wrongTaskCount), null);
});

test("recovery re-verifies semantic-review citations against the exact mission evidence", () => {
  assert.deepEqual(verifyPublicationSnapshot(completeMission(), completeEvents()), {
    complete:true,publicationId,blockedCount:0,progressPercent:100
  });
  const unknownSource = completeEvents();
  unknownSource[1].payload.semanticReview.findings[0].citations[0].sourceId = "mission.unknown";
  assert.equal(verifyPublicationSnapshot(completeMission(), unknownSource), null);
  const alteredQuote = completeEvents();
  alteredQuote[1].payload.semanticReview.findings[0].citations[0].quote = "Mission summary with verifiable Content.";
  assert.equal(verifyPublicationSnapshot(completeMission(), alteredQuote), null);
  const duplicateCitation = completeEvents();
  duplicateCitation[1].payload.semanticReview.findings[0].citations.push({...duplicateCitation[1].payload.semanticReview.findings[0].citations[0]});
  assert.equal(verifyPublicationSnapshot(completeMission(), duplicateCitation), null);
});

test("recovery fails closed for citation-verification metadata and reviewer identity drift", () => {
  const unverified = completeEvents();
  unverified[1].payload.semanticReview.citationsVerified = false;
  assert.equal(verifyPublicationSnapshot(completeMission(), unverified), null);
  const providerMismatch = completeEvents();
  providerMismatch[1].payload.semanticReview.reviewerProvider = "unknown";
  assert.equal(verifyPublicationSnapshot(completeMission(), providerMismatch), null);
  const modelMismatch = completeEvents();
  modelMismatch[1].payload.semanticReview.reviewerModel = "gpt-other";
  assert.equal(verifyPublicationSnapshot(completeMission(), modelMismatch), null);
  const reviewerMismatch = completeEvents();
  reviewerMismatch[1].payload.semanticReview.reviewerId = "system:semantic-review:openai:gpt-4.1";
  assert.equal(verifyPublicationSnapshot(completeMission(), reviewerMismatch), null);
  const invalidTimestamp = completeEvents();
  invalidTimestamp[1].payload.semanticReview.reviewedAt = "not-a-timestamp";
  assert.equal(verifyPublicationSnapshot(completeMission(), invalidTimestamp), null);
  const futureTimestamp = completeEvents();
  futureTimestamp[1].payload.semanticReview.reviewedAt = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(completeMission(), futureTimestamp), null);
});

test("recovery validates exact merged AI findings and citation provenance", () => {
  const missingAiFinding = completeEvents();
  missingAiFinding[1].payload.findings = [];
  assert.equal(verifyPublicationSnapshot(completeMission(), missingAiFinding), null);
  const changedCode = completeEvents();
  changedCode[1].payload.findings[0].code = "AI_OTHER";
  assert.equal(verifyPublicationSnapshot(completeMission(), changedCode), null);
  const changedMessage = completeEvents();
  changedMessage[1].payload.findings[0].message = "Altered finding";
  assert.equal(verifyPublicationSnapshot(completeMission(), changedMessage), null);
  const extraAiFinding = completeEvents();
  extraAiFinding[1].payload.findings.push({code:"AI_INJECTED",severity:"minor",message:"Injected",citations:[]});
  assert.equal(verifyPublicationSnapshot(completeMission(), extraAiFinding), null);
  const gateScopeMismatch = completeEvents();
  gateScopeMismatch[1].payload.deterministicGate.workspaceId = "workspace-other";
  assert.equal(verifyPublicationSnapshot(completeMission(), gateScopeMismatch), null);
  const gateReviewerMismatch = completeEvents();
  gateReviewerMismatch[1].payload.deterministicGate.reviewerAgentId = "other-reviewer";
  assert.equal(verifyPublicationSnapshot(completeMission(), gateReviewerMismatch), null);
});

test("partial recovery accepts citations to task evidence and blocked reasons only when exact", () => {
  const validTaskCitation = partialEvents();
  validTaskCitation[1].payload.semanticReview.findings[0].citations = [{sourceId:"task.task-2.blocked_reason",quote:"External prerequisite missing."}];
  validTaskCitation[1].payload.findings[0].citations = [{sourceId:"task.task-2.blocked_reason",quote:"External prerequisite missing."}];
  assert.deepEqual(verifyPublicationSnapshot(partialMission(), validTaskCitation), {
    complete:false,publicationId,blockedCount:1,progressPercent:60
  });
  const invalidTaskSource = partialEvents();
  invalidTaskSource[1].payload.semanticReview.findings[0].citations = [{sourceId:"task.task-3.blocked_reason",quote:"External prerequisite missing."}];
  invalidTaskSource[1].payload.findings[0].citations = [{sourceId:"task.task-3.blocked_reason",quote:"External prerequisite missing."}];
  assert.equal(verifyPublicationSnapshot(partialMission(), invalidTaskSource), null);
});

test("recovery rejects deterministic-gate verdict and quality-score contradictions", () => {
  const gateVerdict = partialEvents();
  gateVerdict[1].payload.deterministicGate.verdict = "revision_required";
  assert.equal(verifyPublicationSnapshot(partialMission(), gateVerdict), null);
  const gateFindingMismatch = partialEvents();
  gateFindingMismatch[1].payload.deterministicGate.findings = [{code:"GATE_MAJOR",severity:"major",message:"Major gate finding."}];
  assert.equal(verifyPublicationSnapshot(partialMission(), gateFindingMismatch), null);
  const wrongScore = partialEvents();
  wrongScore[1].payload.deterministicGate.qualityScore = 90;
  assert.equal(verifyPublicationSnapshot(partialMission(), wrongScore), null);
  const missingQualityFinding = partialEvents();
  missingQualityFinding[1].payload.deterministicGate.qualityChecks[1].passed = false;
  missingQualityFinding[1].payload.deterministicGate.qualityScore = 67;
  missingQualityFinding[1].payload.deterministicGate.verdict = "revision_required";
  missingQualityFinding[1].payload.verdict = "revision_required";
  assert.equal(verifyPublicationSnapshot(partialMission(), missingQualityFinding), null);
});

test("recovery requires semantic-review severity to support its verdict", () => {
  const majorAccepted = partialEvents();
  majorAccepted[1].payload.semanticReview.findings[0].severity = "major";
  majorAccepted[1].payload.findings[0].severity = "major";
  assert.equal(verifyPublicationSnapshot(partialMission(), majorAccepted), null);
  const blockingRevision = partialEvents();
  blockingRevision[1].payload.semanticReview.findings[0].severity = "blocking";
  blockingRevision[1].payload.semanticReview.verdict = "revision_required";
  blockingRevision[1].payload.findings[0].severity = "blocking";
  blockingRevision[1].payload.verdict = "revision_required";
  assert.equal(verifyPublicationSnapshot(partialMission(), blockingRevision), null);
});

test("recovery accepts a deterministic quality finding only when score, finding, and verdict agree", () => {
  const consistent = partialEvents();
  const gate = consistent[1].payload.deterministicGate;
  gate.qualityChecks[1].passed = false;
  gate.qualityScore = 67;
  gate.findings = [{code:"QUALITY_TRACEABILITY",severity:"major",message:"Evidence traceability verified."}];
  gate.verdict = "revision_required";
  consistent[1].payload.reviewedAt = gate.reviewedAt;
  consistent[1].payload.qualityScore = gate.qualityScore;
  consistent[1].payload.qualityChecks = gate.qualityChecks.map((check:any)=>({...check}));
  consistent[1].payload.findings.unshift({code:"QUALITY_TRACEABILITY",severity:"major",message:"Evidence traceability verified."});
  consistent[1].payload.verdict = "revision_required";
  assert.deepEqual(verifyPublicationSnapshot(partialMission(), consistent), {
    complete:false,publicationId,blockedCount:1,progressPercent:60
  });
});

test("recovery enforces deterministic, semantic, submission and publication chronology", () => {
  const gateAfterSemantic = partialEvents();
  gateAfterSemantic[1].payload.deterministicGate.reviewedAt = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(partialMission(), gateAfterSemantic), null);
  const submittedBeforeSemantic = completeMission();
  submittedBeforeSemantic.result.coo_review.submittedAt = "2026-11-29T05:59:59.000Z";
  assert.equal(verifyPublicationSnapshot(submittedBeforeSemantic, completeEvents()), null);
  const submittedAfterPublication = completeMission();
  submittedAfterPublication.result.coo_review.submittedAt = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(submittedAfterPublication, completeEvents()), null);
  const invalidSubmissionStamp = completeMission();
  invalidSubmissionStamp.result.coo_review.submittedAt = "not-a-timestamp";
  assert.equal(verifyPublicationSnapshot(invalidSubmissionStamp, completeEvents()), null);
  const validChronology = completeEvents();
  validChronology[1].payload.deterministicGate.reviewedAt = "2026-11-29T05:59:59.000Z";
  validChronology[1].payload.reviewedAt = "2026-11-29T05:59:59.000Z";
  validChronology[1].payload.semanticReview.reviewedAt = publishedAt;
  const validChronologyMission = completeMission();
  validChronologyMission.result.coo_review.independentReview.reviewedAt = "2026-11-29T05:59:59.000Z";
  validChronologyMission.result.coo_review.independentReview.deterministicGate.reviewedAt = "2026-11-29T05:59:59.000Z";
  assert.deepEqual(verifyPublicationSnapshot(validChronologyMission, validChronology), {
    complete:true,publicationId,blockedCount:0,progressPercent:100
  });
});

test("recovery rejects malformed, unexpected, or extra audit-envelope fields", () => {
  const malformedTimestamp = completeEvents();
  malformedTimestamp[0].created_at = "not-a-timestamp";
  assert.equal(verifyPublicationSnapshot(completeMission(), malformedTimestamp), null);
  const extraEnvelopeField = completeEvents();
  (extraEnvelopeField[0] as any).actor_id = "unexpected";
  assert.equal(verifyPublicationSnapshot(completeMission(), extraEnvelopeField), null);
  const unexpectedType = completeEvents();
  unexpectedType[0].event_type = "coo.publication.unknown";
  assert.equal(verifyPublicationSnapshot(completeMission(), unexpectedType), null);
});

test("recovery rejects unknown fields in deliverable, review, handoff, and partial audit payloads", () => {
  const extraDeliverable = completeEvents();
  extraDeliverable[0].payload.extra = "not part of the publication contract";
  assert.equal(verifyPublicationSnapshot(completeMission(), extraDeliverable), null);
  const extraReview = completeEvents();
  extraReview[1].payload.extra = "unverified review metadata";
  assert.equal(verifyPublicationSnapshot(completeMission(), extraReview), null);
  const extraHandoff = completeEvents();
  extraHandoff[2].payload.extra = true;
  assert.equal(verifyPublicationSnapshot(completeMission(), extraHandoff), null);
  const extraIncomplete = partialEvents();
  extraIncomplete[2].payload.extra = "unknown field";
  assert.equal(verifyPublicationSnapshot(partialMission(), extraIncomplete), null);
});

test("recovery cross-checks top-level review mirrors against deterministic-gate snapshot", () => {
  const wrongReviewedAt = completeEvents();
  wrongReviewedAt[1].payload.reviewedAt = "2026-11-29T05:59:59.000Z";
  assert.equal(verifyPublicationSnapshot(completeMission(), wrongReviewedAt), null);
  const wrongScore = completeEvents();
  wrongScore[1].payload.qualityScore = 99;
  assert.equal(verifyPublicationSnapshot(completeMission(), wrongScore), null);
  const wrongChecks = completeEvents();
  wrongChecks[1].payload.qualityChecks[0].detail = "Contradictory top-level check";
  assert.equal(verifyPublicationSnapshot(completeMission(), wrongChecks), null);
  const wrongSnapshot = completeMission();
  wrongSnapshot.result.coo_review.independentReview.qualityScore = 99;
  assert.equal(verifyPublicationSnapshot(wrongSnapshot, completeEvents()), null);
  const extraReviewEnvelope = completeMission();
  extraReviewEnvelope.result.coo_review.extra = "unvalidated";
  assert.equal(verifyPublicationSnapshot(extraReviewEnvelope, completeEvents()), null);
});

test("recovery rejects unknown keys in deterministic, semantic, and independent review snapshots", () => {
  const extraGate = completeEvents();
  extraGate[1].payload.deterministicGate.extra = "unknown";
  assert.equal(verifyPublicationSnapshot(completeMission(), extraGate), null);
  const extraSemantic = completeEvents();
  extraSemantic[1].payload.semanticReview.extra = "unknown";
  assert.equal(verifyPublicationSnapshot(completeMission(), extraSemantic), null);
  const extraIndependent = completeMission();
  extraIndependent.result.coo_review.independentReview.extra = "unknown";
  assert.equal(verifyPublicationSnapshot(extraIndependent, completeEvents()), null);
});

test("audit event timestamps accept equivalent timezone representations of the same transaction instant", () => {
  const events = completeEvents();
  events[1].created_at = "2026-11-29T06:00:00+00:00";
  events[2].created_at = "2026-11-29T06:00:00+00:00";
  assert.deepEqual(verifyPublicationSnapshot(completeMission(), events), {
    complete: true, publicationId, blockedCount: 0, progressPercent: 100,
  });
});

test("recovery rejects duplicate task IDs and unknown task-result fields", () => {
  const duplicate = partialMission();
  duplicate.result.task_results.push({...duplicate.result.task_results[0]});
  assert.equal(verifyPublicationSnapshot(duplicate, partialEvents()), null);
  const extraField = completeMission();
  extraField.result.task_results[0].unexpected = "unvalidated";
  assert.equal(verifyPublicationSnapshot(extraField, completeEvents()), null);
});

test("recovery rejects invalid task progress values instead of clamping or truncating", () => {
  for (const progress of [-1, 101, 99.5, "100"]) {
    const mission = completeMission();
    mission.result.task_results[0].progressPercent = progress;
    assert.equal(verifyPublicationSnapshot(mission, completeEvents()), null);
  }
});

test("recovery requires concrete deliverable and consistent status for completed tasks", () => {
  const shortDeliverable = completeMission();
  shortDeliverable.result.task_results[0].deliverable = "done";
  assert.equal(verifyPublicationSnapshot(shortDeliverable, completeEvents()), null);
  const staleBlockedReason = completeMission();
  staleBlockedReason.result.task_results[0].blockedReason = "still blocked";
  assert.equal(verifyPublicationSnapshot(staleBlockedReason, completeEvents()), null);
  const notFullyDone = completeMission();
  notFullyDone.result.task_results[0].progressPercent = 99;
  assert.equal(verifyPublicationSnapshot(notFullyDone, completeEvents()), null);
});

test("recovery rejects blocked tasks without a reason and in-progress tasks marked complete", () => {
  const missingBlockedReason = partialMission();
  missingBlockedReason.result.task_results[1].blockedReason = "";
  assert.equal(verifyPublicationSnapshot(missingBlockedReason, partialEvents()), null);
  const inProgressAt100 = partialMission();
  inProgressAt100.result.task_results[1].status = "in_progress";
  inProgressAt100.result.task_results[1].progressPercent = 100;
  inProgressAt100.result.task_results[1].blockedReason = "";
  assert.equal(verifyPublicationSnapshot(inProgressAt100, partialEvents()), null);
});

test("partial recovery requires the mission and audit reason to match derived task state", () => {
  assert.deepEqual(verifyPublicationSnapshot(partialMission(), partialEvents()), {
    complete: false, publicationId, blockedCount: 1, progressPercent: 60,
  });
  const jointlyTampered = partialMission();
  const jointlyTamperedEvents = partialEvents();
  jointlyTampered.blocked_reason = "Unrelated reason";
  jointlyTamperedEvents[2].payload.reason = "Unrelated reason";
  assert.equal(verifyPublicationSnapshot(jointlyTampered, jointlyTamperedEvents), null);
  const eventMismatch = partialMission();
  const eventMismatchEvents = partialEvents();
  eventMismatchEvents[2].payload.reason = "Unrelated reason";
  assert.equal(verifyPublicationSnapshot(eventMismatch, eventMismatchEvents), null);
});

test("complete recovery requires the exact worker-generated validation handoff reason", () => {
  assert.deepEqual(verifyPublicationSnapshot(completeMission(), completeEvents()), {
    complete: true, publicationId, blockedCount: 0, progressPercent: 100,
  });
  const missingReason = completeMission();
  missingReason.blocked_reason = "";
  assert.equal(verifyPublicationSnapshot(missingReason, completeEvents()), null);
  const alteredReason = completeMission();
  alteredReason.blocked_reason = "Livrables soumis";
  assert.equal(verifyPublicationSnapshot(alteredReason, completeEvents()), null);
  assert.ok(worker.includes('reason=complete?"Livrables soumis — validation indépendante et décision COO requises avant clôture."'));
});

test("recovery reconciles persisted operational task completion evidence", () => {
  const missingEvidenceMission = completeMission();
  const missingEvidenceRows = operationalTaskRows(missingEvidenceMission);
  missingEvidenceRows[0].completion_evidence = null;
  assert.equal(verifyPublicationSnapshot(missingEvidenceMission, completeEvents(), missingEvidenceRows), null);

  const wrongPublicationMission = completeMission();
  const wrongPublicationRows = operationalTaskRows(wrongPublicationMission);
  wrongPublicationRows[0].completion_evidence.publicationId = "another-publication";
  assert.equal(verifyPublicationSnapshot(wrongPublicationMission, completeEvents(), wrongPublicationRows), null);

  const extraTaskMission = completeMission();
  const extraTaskRows = operationalTaskRows(extraTaskMission);
  extraTaskRows.push({ id: "extra-task", workspace_id: workspaceId, mission_id: missionId, completion_evidence: null });
  assert.equal(verifyPublicationSnapshot(extraTaskMission, completeEvents(), extraTaskRows), null);

  const incompleteEvidenceMission = partialMission();
  const incompleteEvidenceRows = operationalTaskRows(incompleteEvidenceMission);
  incompleteEvidenceRows[1].completion_evidence = {
    source: "coo_agent_result", workspaceId, missionId, taskId: "task-2",
    publicationId, summary: "Task 2 partial summary.", deliverable: "Task 2 partial output.", submittedAt: publishedAt,
  };
  assert.equal(verifyPublicationSnapshot(incompleteEvidenceMission, partialEvents(), incompleteEvidenceRows), null);
});

test("recovery supports a complete mission with no COO task catalogue", () => {
  const mission = completeMission();
  mission.input_context.cooTasks = [];
  mission.result.task_results = [];
  const events = completeEvents();
  events[0].payload.taskDeliverables = [];
  events[2].payload.taskCount = 0;
  assert.deepEqual(verifyPublicationSnapshot(mission, events, []), {
    complete: true, publicationId, blockedCount: 0, progressPercent: 100,
  });
});

test("recovery rejects unknown execution states and review snapshots on partial publications", () => {
  const unknownCompleteState = completeMission();
  unknownCompleteState.result.execution_state = "completed";
  assert.equal(verifyPublicationSnapshot(unknownCompleteState, completeEvents()), null);

  const unknownPartialState = partialMission();
  unknownPartialState.result.execution_state = "unknown";
  assert.equal(verifyPublicationSnapshot(unknownPartialState, partialEvents()), null);
  const missingPartialState = partialMission();
  delete missingPartialState.result.execution_state;
  assert.equal(verifyPublicationSnapshot(missingPartialState, partialEvents()), null);
  const partialWithReviewSnapshot = partialMission();
  partialWithReviewSnapshot.result.coo_review = {
    status: "pending", closureEligible: false, independentReview: cloneFixture(reviewReport),
    submittedAt: publishedAt, publicationId,
  };
  assert.equal(verifyPublicationSnapshot(partialWithReviewSnapshot, partialEvents()), null);
  assert.ok(recovery.includes("result.execution_state === undefined"));
  assert.ok(recovery.includes("result.coo_review === undefined"));
});

test("complete recovery rejects a correlated incomplete-task audit event", () => {
  const mission = completeMission();
  const events = completeEvents();
  events.push(event("coo.tasks.incomplete", {
    atomic: true, blockedCount: 0, incompleteTasks: [], progressPercent: 100,
    reason: "Contradictory partial-task event",
  }));
  assert.equal(verifyPublicationSnapshot(mission, events), null);
  assert.ok(recovery.includes("incompleteEvents.length !== 0"));
});

test("recovery binds reviewer separation of duty to the executing agent", () => {
  const wrongScopeMission = completeMission();
  const wrongScopeEvents = completeEvents();
  const wrongExecutor = "executor-other";
  wrongScopeEvents[1].payload.submittingAgentId = wrongExecutor;
  wrongScopeEvents[1].payload.deterministicGate.submittingAgentId = wrongExecutor;
  wrongScopeMission.result.coo_review.independentReview.submittingAgentId = wrongExecutor;
  wrongScopeMission.result.coo_review.independentReview.deterministicGate.submittingAgentId = wrongExecutor;
  assert.equal(verifyPublicationSnapshot(wrongScopeMission, wrongScopeEvents), null);

  const selfReviewMission = completeMission();
  const selfReviewEvents = completeEvents();
  const semanticReviewer = semanticReviewFixture.reviewerId;
  selfReviewEvents[1].payload.submittingAgentId = semanticReviewer;
  selfReviewEvents[1].payload.deterministicGate.submittingAgentId = semanticReviewer;
  selfReviewMission.result.coo_review.independentReview.submittingAgentId = semanticReviewer;
  selfReviewMission.result.coo_review.independentReview.deterministicGate.submittingAgentId = semanticReviewer;
  assert.equal(verifyCommittedPublicationSnapshot(selfReviewMission, selfReviewEvents, {
    ...scope, submittingAgentId: semanticReviewer,
  }, operationalTaskRows(selfReviewMission)), null);
});

test("recovery revalidates mission-level deliverable quality and list types", () => {
  assert.ok(recovery.includes("result.summary.trim().length < 20"));
  assert.ok(recovery.includes("result.analysis.trim().length < 40"));
  assert.ok(recovery.includes("result.deliverables.length === 0"));

  assert.ok(recovery.includes("result.next_steps.length === 0"));
  assert.ok(recovery.includes("result.next_steps.some(item => typeof item !== \"string\" || item.trim().length < 10)"));
  assert.ok(recovery.includes('result.risks.some(item => typeof item !== "string" || !item.trim())'));
  assert.ok(recovery.includes('result.assumptions.some(item => typeof item !== "string" || !item.trim())'));
  assert.ok(worker.includes("Array.isArray(output.next_steps)"));
  assert.ok(worker.includes("Array.isArray(output.risks)"));
  assert.ok(worker.includes("Array.isArray(output.assumptions)"));

  const weakDeliverable = completeMission();
  weakDeliverable.result.deliverables = ["OK"];
  const weakDeliverableEvents = completeEvents();
  weakDeliverableEvents[0].payload.deliverables = ["OK"];
  assert.equal(verifyPublicationSnapshot(weakDeliverable, weakDeliverableEvents), null);

  const malformedRisks = completeMission();
  malformedRisks.result.risks = "not-an-array" as any;
  assert.equal(verifyPublicationSnapshot(malformedRisks, completeEvents()), null);
  const malformedAssumptions = completeMission();
  malformedAssumptions.result.assumptions = { invented: true } as any;
  assert.equal(verifyPublicationSnapshot(malformedAssumptions, completeEvents()), null);
  const missingNextSteps = completeMission();
  missingNextSteps.result.next_steps = [];
  assert.equal(verifyPublicationSnapshot(missingNextSteps, completeEvents()), null);
  const weakNextStep = completeMission();
  weakNextStep.result.next_steps = ["OK"];
  assert.equal(verifyPublicationSnapshot(weakNextStep, completeEvents()), null);
  const blankRisk = completeMission();
  blankRisk.result.risks = ["  "];
  assert.equal(verifyPublicationSnapshot(blankRisk, completeEvents()), null);
  const blankAssumption = completeMission();
  blankAssumption.result.assumptions = [" "];
  assert.equal(verifyPublicationSnapshot(blankAssumption, completeEvents()), null);

  const weakSummary = completeMission();
  weakSummary.result.summary = "short";
  const weakSummaryEvents = completeEvents();
  weakSummaryEvents[0].payload.summary = "short";
  weakSummaryEvents[1].payload.semanticReview.findings[0].citations[0].quote = "short";
  weakSummaryEvents[1].payload.findings[0].citations[0].quote = "short";
  weakSummary.result.coo_review.independentReview.semanticReview.findings[0].citations[0].quote = "short";
  weakSummary.result.coo_review.independentReview.findings[0].citations[0].quote = "short";
  assert.equal(verifyPublicationSnapshot(weakSummary, weakSummaryEvents), null);

  const weakAnalysis = completeMission();
  weakAnalysis.result.analysis = "too brief";
  const weakAnalysisEvents = completeEvents();
  weakAnalysisEvents[0].payload.analysis = "too brief";
  assert.equal(verifyPublicationSnapshot(weakAnalysis, weakAnalysisEvents), null);
});

test("partial-reason recovery mirrors the worker's generated reason contract", () => {
  assert.ok(worker.includes('blockedCount>0?"Blocages à traiter : "'));
  assert.ok(worker.includes('"Exécution partielle : "+incompleteCount+" tâche(s) restent à terminer.'));
});

test("partial recovery accepts a consistent in-progress task without a blocker", () => {
  const mission = partialMission();
  mission.result.task_results[1].status = "in_progress";
  mission.result.task_results[1].blockedReason = "";
  mission.result.task_results[1].progressPercent = 20;
  mission.result.blocked_task_count = 0;
  mission.blocked_reason = "Exécution partielle : 1 tâche(s) restent à terminer.";
  const events = partialEvents();
  (events[0].payload.taskDeliverables as any[])[1].status = "in_progress";
  events[2].payload.blockedCount = 0;
  events[2].payload.reason = mission.blocked_reason;
  assert.deepEqual(verifyPublicationSnapshot(mission, events), {
    complete: false, publicationId, blockedCount: 0, progressPercent: 60,
  });
});

test("recovery rejects empty or insufficient task summaries and weak completed-task summaries", () => {
  const emptySummary = completeMission();
  emptySummary.result.task_results[0].summary = "";
  assert.equal(verifyPublicationSnapshot(emptySummary, completeEvents()), null);
  const shortSummary = completeMission();
  shortSummary.result.task_results[0].summary = "Too short";
  assert.equal(verifyPublicationSnapshot(shortSummary, completeEvents()), null);
  const weakDoneSummary = completeMission();
  weakDoneSummary.result.task_results[0].summary = "Brief but valid";
  assert.equal(verifyPublicationSnapshot(weakDoneSummary, completeEvents()), null);
  const weakBlockedSummary = partialMission();
  weakBlockedSummary.result.task_results[1].summary = "";
  assert.equal(verifyPublicationSnapshot(weakBlockedSummary, partialEvents()), null);
  const weakInProgressSummary = partialMission();
  weakInProgressSummary.result.task_results[1].status = "in_progress";
  weakInProgressSummary.result.task_results[1].blockedReason = "";
  weakInProgressSummary.result.task_results[1].summary = "short";
  assert.equal(verifyPublicationSnapshot(weakInProgressSummary, partialEvents()), null);
});

test("worker enforces task summary quality before publication", () => {
  assert.match(worker, /task\.summary\.trim\(\)\.length\s*<\s*10/);
  assert.match(worker, /task\.summary\.trim\(\)\.length\s*<\s*20/);
});

test("recovery binds published task results to the exact declared COO task catalogue", () => {
  const missingExpected = completeMission();
  missingExpected.input_context.cooTasks = [];
  assert.equal(verifyPublicationSnapshot(missingExpected, completeEvents()), null);
  const duplicateExpected = completeMission();
  duplicateExpected.input_context.cooTasks.push({ id: "task-1", title: "Duplicate task" });
  assert.equal(verifyPublicationSnapshot(duplicateExpected, completeEvents()), null);
  const blankExpectedId = completeMission();
  blankExpectedId.input_context.cooTasks[0].id = " ";
  assert.equal(verifyPublicationSnapshot(blankExpectedId, completeEvents()), null);
  const missingResult = completeMission();
  missingResult.result.task_results = [];
  assert.equal(verifyPublicationSnapshot(missingResult, completeEvents()), null);
  const extraResult = completeMission();
  extraResult.result.task_results.push({ taskId: "task-extra", status: "done", progressPercent: 100, blockedReason: "", summary: "Extra task", deliverable: "Extra task concrete deliverable evidence." });
  assert.equal(verifyPublicationSnapshot(extraResult, completeEvents()), null);
  const mismatchedId = completeMission();
  mismatchedId.result.task_results[0].taskId = "task-other";
  assert.equal(verifyPublicationSnapshot(mismatchedId, completeEvents()), null);
});

test("partial recovery requires incomplete-task evidence to match declared task titles and order", () => {
  const wrongTitle = partialEvents();
  wrongTitle[2].payload.incompleteTasks = ["Renamed task"];
  assert.equal(verifyPublicationSnapshot(partialMission(), wrongTitle), null);
  const extraTitle = partialEvents();
  extraTitle[2].payload.incompleteTasks = ["Task 2", "Undeclared task"];
  assert.equal(verifyPublicationSnapshot(partialMission(), extraTitle), null);
  const missingTitle = partialMission();
  missingTitle.input_context.cooTasks[1].title = "";
  assert.equal(verifyPublicationSnapshot(missingTitle, partialEvents()), null);
});


test("recovery rejects deterministic review task references outside the declared COO catalogue", () => {
  const unknownTask = partialEvents();
  const unknownFinding = { code: "TASK_SCOPE", severity: "minor", message: "Task reference verified.", taskId: "task-unknown" };
  unknownTask[1].payload.deterministicGate.findings = [unknownFinding];
  unknownTask[1].payload.deterministicGate.verdict = "revision_required";
  unknownTask[1].payload.findings.unshift(unknownFinding);
  unknownTask[1].payload.verdict = "revision_required";
  assert.equal(verifyPublicationSnapshot(partialMission(), unknownTask), null);
});

test("worker recovery query includes the declared COO task catalogue", () => {
  assert.ok(worker.includes("&select=workspace_id,mission_id,event_type,payload,created_at&limit=501"));
  assert.ok(worker.includes("&select=id,workspace_id,agent_id,department_id,created_by,input_context,status,result,progress_percent,blocked_reason,updated_at,lease_token,lease_expires_at&limit=1"));
  assert.ok(worker.includes("afe_operational_tasks?workspace_id=eq."));
  assert.ok(worker.includes("return verifyCommittedPublicationSnapshot(mission,events,{missionId:claim.mission_id,workspaceId:claim.workspace_id,submittingAgentId:claim.agent_id},operationalTasks)"));
  assert.ok(worker.includes("deterministicGate:report"));
});


test("E13.40 recovery reconciles persisted operational status, progress, block reason and completion timestamp", () => {
  const complete = completeMission();
  const completeRows = operationalTaskRows(complete);
  assert.equal(verifyPublicationSnapshot(complete, completeEvents(), completeRows)?.complete, true);

  const wrongStatus = completeMission();
  const wrongStatusRows = operationalTaskRows(wrongStatus);
  wrongStatusRows[0].status = "in_progress";
  assert.equal(verifyPublicationSnapshot(wrongStatus, completeEvents(), wrongStatusRows), null);

  const wrongProgress = completeMission();
  const wrongProgressRows = operationalTaskRows(wrongProgress);
  wrongProgressRows[0].progress_percent = 99;
  assert.equal(verifyPublicationSnapshot(wrongProgress, completeEvents(), wrongProgressRows), null);

  const missingCompletion = completeMission();
  const missingCompletionRows = operationalTaskRows(missingCompletion);
  missingCompletionRows[0].completed_at = null;
  assert.equal(verifyPublicationSnapshot(missingCompletion, completeEvents(), missingCompletionRows), null);

  const staleCompletion = completeMission();
  const staleCompletionRows = operationalTaskRows(staleCompletion);
  staleCompletionRows[0].completed_at = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(staleCompletion, completeEvents(), staleCompletionRows), null);
});

test("E13.40 partial recovery reconciles blocked and in-progress operational task states", () => {
  const partial = partialMission();
  const rows = operationalTaskRows(partial);
  assert.deepEqual(verifyPublicationSnapshot(partial, partialEvents(), rows), {
    complete: false, publicationId, blockedCount: 1, progressPercent: 60,
  });

  const wrongBlockedStatus = partialMission();
  const wrongBlockedRows = operationalTaskRows(wrongBlockedStatus);
  wrongBlockedRows[1].status = "in_progress";
  assert.equal(verifyPublicationSnapshot(wrongBlockedStatus, partialEvents(), wrongBlockedRows), null);

  const wrongBlockedProgress = partialMission();
  const wrongBlockedProgressRows = operationalTaskRows(wrongBlockedProgress);
  wrongBlockedProgressRows[1].progress_percent = 21;
  assert.equal(verifyPublicationSnapshot(wrongBlockedProgress, partialEvents(), wrongBlockedProgressRows), null);

  const wrongReason = partialMission();
  const wrongReasonRows = operationalTaskRows(wrongReason);
  wrongReasonRows[1].blocked_reason = "Different blocker";
  assert.equal(verifyPublicationSnapshot(wrongReason, partialEvents(), wrongReasonRows), null);

  const completedPartialTask = partialMission();
  const completedPartialRows = operationalTaskRows(completedPartialTask);
  completedPartialRows[1].completed_at = publishedAt;
  assert.equal(verifyPublicationSnapshot(completedPartialTask, partialEvents(), completedPartialRows), null);
});

test("E13.40 worker reads operational task state fields needed for post-commit recovery", () => {
  assert.ok(worker.includes("&select=id,workspace_id,mission_id,department_id,assigned_agent_id,coo_task_key,created_by,created_at,priority,due_at,title,description,status,progress_percent,blocked_reason,completed_at,updated_at,completion_exception_reason,completion_evidence&limit=501"));
});


test("E13.41 recovery reconciles task update timestamps and completion exceptions against the atomic publication", () => {
  const complete = completeMission();
  const completeRows = operationalTaskRows(complete);
  assert.equal(verifyPublicationSnapshot(complete, completeEvents(), completeRows)?.complete, true);

  const missingUpdatedAt = completeMission();
  const missingUpdatedAtRows = operationalTaskRows(missingUpdatedAt);
  missingUpdatedAtRows[0].updated_at = null;
  assert.equal(verifyPublicationSnapshot(missingUpdatedAt, completeEvents(), missingUpdatedAtRows), null);

  const staleUpdatedAt = completeMission();
  const staleUpdatedAtRows = operationalTaskRows(staleUpdatedAt);
  staleUpdatedAtRows[0].updated_at = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(staleUpdatedAt, completeEvents(), staleUpdatedAtRows), null);

  const unexpectedException = completeMission();
  const unexpectedExceptionRows = operationalTaskRows(unexpectedException);
  unexpectedExceptionRows[0].completion_exception_reason = "Contradictory exception";
  assert.equal(verifyPublicationSnapshot(unexpectedException, completeEvents(), unexpectedExceptionRows), null);
});

test("E13.41 partial recovery requires transaction-matched task updates and cleared completion exceptions", () => {
  const partial = partialMission();
  const rows = operationalTaskRows(partial);
  assert.deepEqual(verifyPublicationSnapshot(partial, partialEvents(), rows), {
    complete: false, publicationId, blockedCount: 1, progressPercent: 60,
  });

  const stalePartial = partialMission();
  const stalePartialRows = operationalTaskRows(stalePartial);
  stalePartialRows[1].updated_at = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(stalePartial, partialEvents(), stalePartialRows), null);

  const exceptionPartial = partialMission();
  const exceptionPartialRows = operationalTaskRows(exceptionPartial);
  exceptionPartialRows[1].completion_exception_reason = "Old exception";
  assert.equal(verifyPublicationSnapshot(exceptionPartial, partialEvents(), exceptionPartialRows), null);
});

test("E13.41 worker reads task update timestamp and exception columns for recovery validation", () => {
  assert.ok(worker.includes("&select=id,workspace_id,mission_id,department_id,assigned_agent_id,coo_task_key,created_by,created_at,priority,due_at,title,description,status,progress_percent,blocked_reason,completed_at,updated_at,completion_exception_reason,completion_evidence&limit=501"));
});

test("E13.41 atomic publication clears completion exceptions and stamps task rows inside the same transaction", () => {
  assert.ok(publicationMigration.includes("completion_exception_reason=NULL,updated_at=now()"));
  assert.ok(publicationMigration.includes("INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)"));
  assert.ok(publicationMigration.includes("mission.awaiting_coo_validation"));
  assert.ok(publicationMigration.includes("mission.deliverables.submitted"));
});


test("E13.42 recovery reconciles the mission-level update timestamp to the atomic publication", () => {
  const complete = completeMission();
  assert.equal(verifyPublicationSnapshot(complete, completeEvents())?.complete, true);

  const missingMissionTimestamp = completeMission();
  missingMissionTimestamp.updated_at = null;
  assert.equal(verifyPublicationSnapshot(missingMissionTimestamp, completeEvents()), null);

  const staleMissionTimestamp = completeMission();
  staleMissionTimestamp.updated_at = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(staleMissionTimestamp, completeEvents()), null);
});

test("E13.42 partial recovery requires mission updated_at to match the publication transaction", () => {
  const partial = partialMission();
  assert.deepEqual(verifyPublicationSnapshot(partial, partialEvents()), {
    complete: false, publicationId, blockedCount: 1, progressPercent: 60,
  });

  const stalePartial = partialMission();
  stalePartial.updated_at = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(stalePartial, partialEvents()), null);
});

test("E13.42 worker reads the mission update timestamp for recovery validation", () => {
  assert.ok(worker.includes("&select=id,workspace_id,agent_id,department_id,created_by,input_context,status,result,progress_percent,blocked_reason,updated_at,lease_token,lease_expires_at&limit=1"));
});

test("E13.42 atomic publication updates the mission timestamp in the same transaction as the publication event", () => {
  assert.ok(publicationMigration.includes("blocked_reason=left(COALESCE(p_blocked_reason"));
  assert.ok(publicationMigration.includes("lease_token=NULL,lease_expires_at=NULL,updated_at=now()"));
  assert.ok(publicationMigration.includes("INSERT INTO public.afe_agent_events(workspace_id,mission_id,agent_id,actor_type,event_type,payload)"));
});


test("E13.43 recovery reconciles persisted task title and description with the mission catalogue", () => {
  const complete = completeMission();
  const completeRows = operationalTaskRows(complete);
  assert.equal(verifyPublicationSnapshot(complete, completeEvents(), completeRows)?.complete, true);

  const staleTitle = completeMission();
  const staleTitleRows = operationalTaskRows(staleTitle);
  staleTitleRows[0].title = "Changed task title";
  assert.equal(verifyPublicationSnapshot(staleTitle, completeEvents(), staleTitleRows), null);

  const staleDescription = completeMission();
  const staleDescriptionRows = operationalTaskRows(staleDescription);
  staleDescriptionRows[0].description = "Unexpected task description";
  assert.equal(verifyPublicationSnapshot(staleDescription, completeEvents(), staleDescriptionRows), null);
});

test("E13.43 partial recovery rejects changed metadata for blocked and in-progress operational tasks", () => {
  const partial = partialMission();
  const rows = operationalTaskRows(partial);
  assert.deepEqual(verifyPublicationSnapshot(partial, partialEvents(), rows), {
    complete: false, publicationId, blockedCount: 1, progressPercent: 60,
  });

  const changedMetadata = partialMission();
  const changedRows = operationalTaskRows(changedMetadata);
  changedRows[1].title = "Altered blocked task";
  assert.equal(verifyPublicationSnapshot(changedMetadata, partialEvents(), changedRows), null);
});

test("E13.43 worker reads task title and description for recovery metadata validation", () => {
  assert.ok(worker.includes("&select=id,workspace_id,mission_id,department_id,assigned_agent_id,coo_task_key,created_by,created_at,priority,due_at,title,description,status,progress_percent,blocked_reason,completed_at,updated_at,completion_exception_reason,completion_evidence&limit=501"));
});

test("E13.43 atomic dispatch persists task catalogue title and description", () => {
  assert.ok(taskDispatchMigration.includes("task->>'title'"));
  assert.ok(taskDispatchMigration.includes("COALESCE(task->>'description','')"));
});


test("E13.43 recovery rejects invalid task catalogue title and description metadata", () => {
  const missingTitle = completeMission();
  missingTitle.input_context.cooTasks[0].title = " ";
  assert.equal(verifyPublicationSnapshot(missingTitle, completeEvents()), null);

  const invalidDescription = completeMission();
  invalidDescription.input_context.cooTasks[0].description = { unexpected: true };
  assert.equal(verifyPublicationSnapshot(invalidDescription, completeEvents()), null);
});

test("E13.44 recovery binds mission agent and department to the worker claim", () => {
  const valid = completeMission();
  assert.equal(verifyPublicationSnapshot(valid, completeEvents())?.complete, true);

  const wrongAgent = completeMission();
  wrongAgent.agent_id = "other-agent";
  assert.equal(verifyPublicationSnapshot(wrongAgent, completeEvents()), null);

  const missingDepartment = completeMission();
  missingDepartment.department_id = null;
  assert.equal(verifyPublicationSnapshot(missingDepartment, completeEvents()), null);
});

test("E13.44 recovery rejects operational task department or assignee mismatch", () => {
  const wrongDepartment = completeMission();
  const departmentRows = operationalTaskRows(wrongDepartment);
  departmentRows[0].department_id = "other-department";
  assert.equal(verifyPublicationSnapshot(wrongDepartment, completeEvents(), departmentRows), null);

  const wrongAssignee = completeMission();
  const assigneeRows = operationalTaskRows(wrongAssignee);
  assigneeRows[0].assigned_agent_id = "other-agent";
  assert.equal(verifyPublicationSnapshot(wrongAssignee, completeEvents(), assigneeRows), null);
});

test("E13.44 recovery reconciles stable COO task keys and rejects duplicate or tampered keys", () => {
  const valid = completeMission();
  const rows = operationalTaskRows(valid);
  assert.equal(verifyPublicationSnapshot(valid, completeEvents(), rows)?.complete, true);

  const changedKey = completeMission();
  const changedRows = operationalTaskRows(changedKey);
  changedRows[0].coo_task_key = "wrong-task-key";
  assert.equal(verifyPublicationSnapshot(changedKey, completeEvents(), changedRows), null);

  const duplicateKeys = partialMission();
  duplicateKeys.input_context.cooTasks[1].taskKey = duplicateKeys.input_context.cooTasks[0].taskKey;
  assert.equal(verifyPublicationSnapshot(duplicateKeys, partialEvents()), null);

  const malformedKey = completeMission();
  malformedKey.input_context.cooTasks[0].taskKey = "  ";
  assert.equal(verifyPublicationSnapshot(malformedKey, completeEvents()), null);
});

test("E13.44 legacy task catalog without a stable key requires a null persisted key", () => {
  const legacy = completeMission();
  delete legacy.input_context.cooTasks[0].taskKey;
  const rows = operationalTaskRows(legacy);
  assert.equal(rows[0].coo_task_key, null);
  assert.equal(verifyPublicationSnapshot(legacy, completeEvents(), rows)?.complete, true);

  rows[0].coo_task_key = "unexpected-key";
  assert.equal(verifyPublicationSnapshot(legacy, completeEvents(), rows), null);
});

test("E13.44 worker selects assignment and stable-key fields for read-only recovery", () => {
  assert.ok(worker.includes("&select=id,workspace_id,agent_id,department_id,created_by,input_context,status,result,progress_percent,blocked_reason,updated_at,lease_token,lease_expires_at&limit=1"));
  assert.ok(worker.includes("&select=id,workspace_id,mission_id,department_id,assigned_agent_id,coo_task_key,created_by,created_at,priority,due_at,title,description,status,progress_percent,blocked_reason,completed_at,updated_at,completion_exception_reason,completion_evidence&limit=501"));
});

test("E13.44 atomic COO dispatch persists task key, department and assigned agent", () => {
  assert.ok(taskDispatchMigration.includes("coo_task_key"));
  assert.ok(taskDispatchMigration.includes("task->>'task_key'"));
  assert.ok(taskDispatchMigration.includes("department_id"));
  assert.ok(taskDispatchMigration.includes("assigned_agent_id"));
  assert.ok(taskDispatchMigration.includes("p_department_id"));
  assert.ok(taskDispatchMigration.includes("p_director_id"));
});

test("E13.45 recovery reconciles operational task creator provenance", () => {
  const valid = completeMission();
  assert.equal(verifyPublicationSnapshot(valid, completeEvents())?.complete, true);

  const mismatch = completeMission();
  const rows = operationalTaskRows(mismatch);
  rows[0].created_by = "other-user";
  assert.equal(verifyPublicationSnapshot(mismatch, completeEvents(), rows), null);
});

test("E13.45 recovery rejects task rows created after the atomic publication", () => {
  const mission = completeMission();
  const rows = operationalTaskRows(mission);
  rows[0].created_at = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyPublicationSnapshot(mission, completeEvents(), rows), null);

  rows[0].created_at = "invalid-timestamp";
  assert.equal(verifyPublicationSnapshot(mission, completeEvents(), rows), null);
});

test("E13.45 legacy mission without creator preserves task creator compatibility", () => {
  const mission = completeMission();
  mission.created_by = null;
  const rows = operationalTaskRows(mission);
  rows[0].created_by = "legacy-task-creator";
  assert.equal(verifyPublicationSnapshot(mission, completeEvents(), rows)?.complete, true);
});

test("E13.45 worker reads mission and operational task creation provenance", () => {
  assert.ok(worker.includes("&select=id,workspace_id,agent_id,department_id,created_by,input_context,status,result,progress_percent,blocked_reason,updated_at,lease_token,lease_expires_at&limit=1"));
  assert.ok(worker.includes("&select=id,workspace_id,mission_id,department_id,assigned_agent_id,coo_task_key,created_by,created_at,priority,due_at,title,description,status,progress_percent,blocked_reason,completed_at,updated_at,completion_exception_reason,completion_evidence&limit=501"));
});

test("E13.45 atomic COO dispatch binds mission and task creator", () => {
  assert.ok(taskDispatchMigration.includes("created_by"));
  assert.ok(taskDispatchMigration.includes("p_created_by"));
});

test("E13.46 recovery reconciles operational task priority and due date", () => {
  const mission = completeMission();
  mission.input_context.cooTasks[0].priority = 4;
  mission.input_context.cooTasks[0].dueAt = "2026-11-29T07:00:00.000Z";
  const rows = operationalTaskRows(mission);
  assert.equal(verifyPublicationSnapshot(mission, completeEvents(), rows)?.complete, true);
  rows[0].priority = 5;
  assert.equal(verifyPublicationSnapshot(mission, completeEvents(), rows), null);
  rows[0].priority = 4;
  rows[0].due_at = "2026-11-29T07:01:00.000Z";
  assert.equal(verifyPublicationSnapshot(mission, completeEvents(), rows), null);
  rows[0].due_at = "invalid-date";
  assert.equal(verifyPublicationSnapshot(mission, completeEvents(), rows), null);
});
test("E13.46 rejects malformed task priority or due-date catalogue metadata", () => {
  const invalidPriority = completeMission();
  invalidPriority.input_context.cooTasks[0].priority = 0;
  assert.equal(verifyPublicationSnapshot(invalidPriority, completeEvents()), null);
  const invalidDueAt = completeMission();
  invalidDueAt.input_context.cooTasks[0].dueAt = "not-a-date";
  assert.equal(verifyPublicationSnapshot(invalidDueAt, completeEvents()), null);
});
test("E13.46 legacy catalogue without priority or due date remains compatible", () => {
  const mission = completeMission();
  delete mission.input_context.cooTasks[0].priority;
  delete mission.input_context.cooTasks[0].dueAt;
  const rows = operationalTaskRows(mission);
  rows[0].priority = 2;
  rows[0].due_at = "2026-12-02T07:00:00.000Z";
  assert.equal(verifyPublicationSnapshot(mission, completeEvents(), rows)?.complete, true);
});
test("E13.46 worker selects priority and due_at for read-only recovery", () => {
  assert.ok(worker.includes("&select=id,workspace_id,mission_id,department_id,assigned_agent_id,coo_task_key,created_by,created_at,priority,due_at,title,description,status,progress_percent,blocked_reason,completed_at,updated_at,completion_exception_reason,completion_evidence&limit=501"));
});
test("E13.46 migration persists task priority and resolved due date in the COO catalogue", () => {
  assert.ok(taskMetadataMigration.includes("'priority',expected_priority"));
  assert.ok(taskMetadataMigration.includes("'dueAt',expected_due_at"));
  assert.ok(taskMetadataMigration.includes("expected_priority:=GREATEST(1,LEAST(5,COALESCE((task->>'priority')::integer,3)))"));
  assert.ok(taskMetadataMigration.includes("expected_due_at:=COALESCE((task->>'due_at')::timestamptz,p_due_at)"));
  assert.ok(taskMetadataMigration.includes("priority=expected_priority AND due_at IS NOT DISTINCT FROM expected_due_at"));
  assert.ok(taskMetadataMigration.includes("Task metadata mismatch"));
  assert.ok(taskMetadataRollback.includes("task->>'title'"));
  assert.ok(!taskMetadataRollback.includes("'dueAt'"));
});
test("E13.47 atomic dispatch rejects idempotent mission and task metadata drift", () => {
  assert.ok(dispatchReplayMetadataMigration.includes("m.agent_id IS DISTINCT FROM p_director_id"));
  assert.ok(dispatchReplayMetadataMigration.includes("m.department_id IS DISTINCT FROM p_department_id"));
  assert.ok(dispatchReplayMetadataMigration.includes("m.created_by IS DISTINCT FROM p_created_by"));
  assert.ok(dispatchReplayMetadataMigration.includes("m.title IS DISTINCT FROM p_mission_title"));
  assert.ok(dispatchReplayMetadataMigration.includes("m.objective IS DISTINCT FROM p_objective"));
  assert.ok(dispatchReplayMetadataMigration.includes("department_id=p_department_id AND assigned_agent_id=p_director_id"));
  assert.ok(dispatchReplayMetadataMigration.includes("created_by IS NOT DISTINCT FROM p_created_by"));
  assert.ok(dispatchReplayMetadataMigration.includes("coo_task_key=tkey"));
  assert.ok(dispatchReplayMetadataMigration.includes("title IS NOT DISTINCT FROM task->>'title'"));
  assert.ok(dispatchReplayMetadataMigration.includes("description IS NOT DISTINCT FROM COALESCE(task->>'description','')"));
  assert.ok(dispatchReplayMetadataMigration.includes("priority=expected_priority AND due_at IS NOT DISTINCT FROM expected_due_at"));
  assert.ok(dispatchReplayMetadataMigration.includes("Mission metadata mismatch"));
  assert.ok(dispatchReplayMetadataMigration.includes("Task metadata mismatch"));
  assert.ok(dispatchReplayMetadataRollback.includes("expected_priority"));
  assert.ok(!dispatchReplayMetadataRollback.includes("Mission metadata mismatch"));
});
test("E13.48 dispatch rejects task catalogue count and metadata drift on idempotent reuse", () => {
  assert.ok(taskCatalogIdempotencyMigration.includes("jsonb_array_length(old_tasks)<>jsonb_array_length(p_tasks)"));
  assert.ok(taskCatalogIdempotencyMigration.includes("Mission task catalogue must be an array"));
  assert.ok(taskCatalogIdempotencyMigration.includes("old_task->>'id' IS NULL"));
  assert.ok(taskCatalogIdempotencyMigration.includes("old_task->>'title' IS DISTINCT FROM task->>'title'"));
  assert.ok(taskCatalogIdempotencyMigration.includes("old_task->>'description' IS DISTINCT FROM COALESCE(task->>'description','')"));
  assert.ok(taskCatalogIdempotencyMigration.includes("old_task->>'taskKey' IS DISTINCT FROM tkey"));
  assert.ok(taskCatalogIdempotencyMigration.includes("old_task->>'priority'"));
  assert.ok(taskCatalogIdempotencyMigration.includes("old_task->>'dueAt'"));
  assert.ok(taskCatalogIdempotencyMigration.includes("Task catalogue count mismatch"));
  assert.ok(taskCatalogIdempotencyMigration.includes("Task catalogue metadata mismatch"));
  assert.ok(taskCatalogIdempotencyRollback.includes("Mission metadata mismatch"));
  assert.ok(!taskCatalogIdempotencyRollback.includes("Task catalogue count mismatch"));
});
test("E13.49 atomic dispatch rejects missing, malformed and duplicate task keys", () => {
  assert.ok(taskKeyValidationMigration.includes("jsonb_typeof(task->'task_key')<>'string'"));
  assert.ok(taskKeyValidationMigration.includes("tkey IS NULL OR tkey<>btrim(tkey)"));
  assert.ok(taskKeyValidationMigration.includes("tkey=ANY(seen_task_keys)"));
  assert.ok(taskKeyValidationMigration.includes("seen_task_keys:=array_append(seen_task_keys,tkey)"));
  assert.ok(taskKeyValidationMigration.includes("Duplicate task key"));
  assert.ok(taskKeyValidationMigration.includes("Invalid task title"));
  assert.ok(taskKeyValidationMigration.includes("Invalid task description"));
  assert.ok(taskKeyValidationRollback.includes("Task catalogue count mismatch"));
  assert.ok(!taskKeyValidationRollback.includes("Duplicate task key"));
});
test("E13.50 dispatch rejects priority coercion and out-of-range values and requires timezone-qualified due_at", () => {
  assert.ok(strictTaskFieldsMigration.includes("jsonb_typeof(task->'priority')<>'number'"));
  assert.ok(strictTaskFieldsMigration.includes("priority_text !~ '^[1-5]$'"));
  assert.ok(strictTaskFieldsMigration.includes("expected_priority:=3"));
  assert.ok(strictTaskFieldsMigration.includes("Invalid task priority"));
  assert.ok(strictTaskFieldsMigration.includes("jsonb_typeof(task->'due_at')<>'string'"));
  assert.ok(strictTaskFieldsMigration.includes("due_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})'"));
  assert.ok(strictTaskFieldsMigration.includes("expected_due_at:=p_due_at"));
  assert.ok(strictTaskFieldsMigration.includes("expected_due_at:=due_text::timestamptz"));
  assert.ok(strictTaskFieldsMigration.includes("Invalid task due_at"));
  assert.ok(strictTaskFieldsRollback.includes("Duplicate task key"));
  assert.ok(!strictTaskFieldsRollback.includes("Invalid task priority"));
  assert.ok(!strictTaskFieldsRollback.includes("Invalid task due_at"));
});
"));
  assert.ok(strictTaskFieldsMigration.includes("expected_due_at:=p_due_at"));
  assert.ok(strictTaskFieldsMigration.includes("expected_due_at:=due_text::timestamptz"));
  assert.ok(strictTaskFieldsMigration.includes("Invalid task due_at"));
  assert.ok(strictTaskFieldsRollback.includes("Duplicate task key"));
  assert.ok(!strictTaskFieldsRollback.includes("Invalid task priority"));
  assert.ok(!strictTaskFieldsRollback.includes("Invalid task due_at"));
});
