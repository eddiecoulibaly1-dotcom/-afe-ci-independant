import { randomUUID, timingSafeEqual } from "node:crypto";
import { callModel, callModelExact } from "../providers.js";
import type { Provider } from "../types.js";
import { runMissionDeliberation } from "./orchestration.js";
import { reviewMissionEvidence } from "./review.js";
import { reviewMissionSemantics } from "./semantic-review.js";
import { classifyRetryFailure, computeRetryDelaySeconds } from "./retry-policy.js";
import { detectRetryAuditScanTruncation } from "./retry-audit-scan-completeness.js";
import { fetchBoundedPages } from "./retry-audit-scan-pagination.js";
import { RetryAuditScanQueryBudget, RetryAuditScanQueryBudgetExceeded, type RetryAuditQuerySource } from "./retry-audit-scan-query-budget.js";
import { createRetryTransitionId, classifyRetryTransitionState } from "./retry-transition-integrity.js";
import { reconcileLeaseRecoveryEvidence } from "./coo-lease-recovery-reconciliation.js";
import { fetchBoundedLeaseRecoveryEvidence, summarizeLeaseRecoveryScan } from "./coo-lease-recovery-scan.js";
import { isCooWorkerExecutionAllowed } from "../coo-worker-safety.js";
import { validateUniqueCooTaskResults, assertCooPublicationFence } from "../coo-idempotency.js";

type Claim={mission_id:string;workspace_id:string;agent_id:string;lease_token:string;attempt_count:number};
type WorkerTick={id:string;startedAt:number;reapedCount:number;dispatchedCount:number};
async function beginWorkerTick(workerKey:string):Promise<WorkerTick>{
 const id=randomUUID(),startedAt=Date.now(),stamp=new Date(startedAt).toISOString();
 await db("afe_coo_worker_ticks",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({
  id,worker_key:workerKey,environment:process.env.VERCEL_ENV??"unknown",status:"running",started_at:stamp,heartbeat_at:stamp
 })});
 return{id,startedAt,reapedCount:0,dispatchedCount:0};
}
async function touchWorkerTick(tickId:string){
 const stamp=new Date().toISOString();
 await db("afe_coo_worker_ticks?id=eq."+encodeURIComponent(tickId),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({heartbeat_at:stamp})});
}
async function finishWorkerTick(tick:WorkerTick,status:"idle"|"awaiting_validation"|"paused"|"retry_scheduled"|"failed",extra:{missionId?:string;error?:string;reapedCount?:number;dispatchedCount?:number}={}){
 const stamp=new Date().toISOString();
 try{
  await db("afe_coo_worker_ticks?id=eq."+encodeURIComponent(tick.id),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({
   status,heartbeat_at:stamp,finished_at:stamp,duration_ms:Math.max(0,Date.now()-tick.startedAt),
   mission_id:extra.missionId??null,reaped_count:extra.reapedCount??tick.reapedCount,
   dispatched_count:extra.dispatchedCount??tick.dispatchedCount,error_message:extra.error?.slice(0,2000)??null
  })});
 }catch{/* Observability must never mask the mission result. */}
}
type LeaseHeartbeat={stop:()=>void;assertOwned:()=>Promise<void>};
function startLeaseHeartbeat(claim:Claim,tickId?:string):LeaseHeartbeat {
 let stopped=false,lost=false,busy=false,failures=0;
 const timer=setInterval(async()=>{
  if(stopped||busy||lost)return;
  busy=true;
  try {
   const renewed=await db<boolean>("rpc/renew_afe_agent_mission_lease",{method:"POST",body:JSON.stringify({p_mission_id:claim.mission_id,p_workspace_id:claim.workspace_id,p_lease_token:claim.lease_token,p_lease_seconds:180})});
   if(renewed!==true){failures++;if(failures>=2)lost=true;}else failures=0;
  } catch { failures++;if(failures>=2)lost=true; } finally { if(tickId)try{await touchWorkerTick(tickId)}catch{} busy=false; }
 },45000);
 timer.unref?.();
 return {
  stop:()=>{stopped=true;clearInterval(timer);},
  assertOwned:async()=>{
   if(lost)throw new Error("Lease perdu : le worker ne peut plus publier ce résultat.");
   const rows=await db<any[]>("afe_agent_missions?id=eq."+encodeURIComponent(claim.mission_id)+"&workspace_id=eq."+encodeURIComponent(claim.workspace_id)+"&lease_token=eq."+encodeURIComponent(claim.lease_token)+"&status=eq.running&lease_expires_at=gt."+encodeURIComponent(new Date().toISOString())+"&select=id&limit=1");
   if(!rows.length)throw new Error("Lease expiré ou repris par un autre worker.");
   failures=0;
  }
 }; 
}
type MissionTaskResult={taskId:string;status:"done"|"in_progress"|"blocked";progressPercent:number;blockedReason:string;summary:string;deliverable:string};
type MissionResult={summary:string;analysis:string;deliverables:string[];risks:string[];next_steps:string[];assumptions:string[];task_results:MissionTaskResult[]};
const missionResultSchema={type:"object",additionalProperties:false,properties:{
 summary:{type:"string"},analysis:{type:"string"},deliverables:{type:"array",items:{type:"string"}},
 risks:{type:"array",items:{type:"string"}},next_steps:{type:"array",items:{type:"string"}},assumptions:{type:"array",items:{type:"string"}},
 task_results:{type:"array",items:{type:"object",additionalProperties:false,properties:{
  taskId:{type:"string"},status:{type:"string",enum:["done","in_progress","blocked"]},
  progressPercent:{type:"integer",minimum:0,maximum:100},blockedReason:{type:"string"},summary:{type:"string"},deliverable:{type:"string"}
 },required:["taskId","status","progressPercent","blockedReason","summary","deliverable"]}}
},required:["summary","analysis","deliverables","risks","next_steps","assumptions","task_results"]};
function config(){const url=process.env.SUPABASE_URL?.replace(/\/$/,"");const key=process.env.SUPABASE_SECRET_KEY??process.env.SUPABASE_SERVICE_ROLE_KEY;const secret=process.env.AGENT_WORKER_SECRET??process.env.CRON_SECRET;if(!url||!key||!secret)throw new Error("Worker configuration incomplete.");return{url,key,secret};}
function sameSecret(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
async function db<T>(path:string,init:RequestInit={}):Promise<T>{const c=config();const r=await fetch(c.url+"/rest/v1/"+path,{...init,headers:{apikey:c.key,Authorization:"Bearer "+c.key,"Content-Type":"application/json",...(init.headers??{})},signal:AbortSignal.timeout(20000)});const t=await r.text();if(!r.ok)throw new Error("Supabase "+r.status+": "+t.slice(0,300));return t?JSON.parse(t) as T:undefined as T;}

function validateMissionDeliverables(output:MissionResult){
 if(!output||typeof output.summary!=="string"||output.summary.trim().length<20)throw new Error("Compte rendu insuffisant : une synthèse opérationnelle vérifiable est obligatoire.");
 if(!output.analysis||output.analysis.trim().length<40)throw new Error("Analyse insuffisante : le raisonnement et les constats doivent être documentés.");
 if(!Array.isArray(output.deliverables)||output.deliverables.length===0||output.deliverables.some(x=>typeof x!=="string"||x.trim().length<20))throw new Error("Livrable absent ou trop sommaire : la mission ne peut pas être clôturée.");
 for(const item of output.deliverables)if(/^(fait|terminé|ok|done|aucun)$/i.test(item.trim()))throw new Error("Un livrable doit décrire un résultat concret, pas un simple statut.");
 for(const task of output.task_results??[]){
  if(task.status==="done"&&(!task.deliverable||task.deliverable.trim().length<20))throw new Error("Chaque tâche terminée doit fournir un livrable concret : "+task.taskId);
  if(task.status==="done"&&task.progressPercent!==100)throw new Error("Une tâche terminée doit être à 100 % : "+task.taskId);
  if(task.status==="blocked"&&!task.blockedReason.trim())throw new Error("Une tâche bloquée doit comporter un motif : "+task.taskId);
 }
}
const INDEPENDENT_REVIEWER_ID = "system:independent-evidence-gate";
async function recordMissionReview(claim:Claim,mission:any,output:MissionResult,executorProvider:Provider){
 const expectedTaskIds:string[] = Array.isArray(mission.input_context?.cooTasks)
  ? mission.input_context.cooTasks.map((task:any)=>String(task.id)).filter(Boolean) : [];
 const report = reviewMissionEvidence({
  workspaceId:claim.workspace_id, missionId:claim.mission_id,
  submittingAgentId:claim.agent_id, reviewerAgentId:INDEPENDENT_REVIEWER_ID,
  expectedTaskIds,
  objective:mission.objective,
  acceptanceCriteria:Array.isArray(mission.input_context?.acceptanceCriteria)?mission.input_context.acceptanceCriteria:[],
  result:{summary:output.summary,analysis:output.analysis,deliverables:output.deliverables,task_results:output.task_results}
 });
 const semanticReview = await reviewMissionSemantics({
  workspaceId:claim.workspace_id, missionId:claim.mission_id, submittingAgentId:claim.agent_id,
  executorProvider, objective:String(mission.objective??""),
  acceptanceCriteria:Array.isArray(mission.input_context?.acceptanceCriteria)?mission.input_context.acceptanceCriteria:[],
  expectedTaskIds,
  result:{summary:output.summary,analysis:output.analysis,deliverables:output.deliverables,task_results:output.task_results}
 }, callModelExact);
 const verdict = report.verdict === "rejected" || semanticReview.verdict === "rejected" ? "rejected" :
  report.verdict === "revision_required" || semanticReview.verdict === "revision_required" ? "revision_required" : "accepted";
 const combined = {...report, reviewerAgentId:semanticReview.reviewerId, verdict, semanticReview,
  findings:[...report.findings,...semanticReview.findings.map(f=>({code:"AI_"+f.code,severity:f.severity==="blocking"?"blocking":f.severity,message:f.message,citations:f.citations}))],
  closureEligible:false as const};
 await db("afe_agent_events",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({
  workspace_id:claim.workspace_id,mission_id:claim.mission_id,agent_id:claim.agent_id,
  actor_type:"worker",event_type:"mission.evidence.reviewed",
  payload:{...combined,reviewerType:"deterministic_independent_evidence_gate",semanticReviewerType:"independent_ai_semantic_reviewer",deterministicGate:report}
 })});
 // AI review is advisory evidence; the COO remains the only authority for closure.
 return combined;
}
async function recordMissionDeliverables(claim:Claim,output:MissionResult){
 await db("afe_agent_events",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({
  workspace_id:claim.workspace_id,mission_id:claim.mission_id,agent_id:claim.agent_id,actor_type:"worker",
  event_type:"mission.deliverables.submitted",
  payload:{summary:output.summary,analysis:output.analysis,deliverables:output.deliverables,taskDeliverables:(output.task_results??[]).map(x=>({taskId:x.taskId,status:x.status,deliverable:x.deliverable,summary:x.summary})),risks:output.risks??[],assumptions:output.assumptions??[]}
 })});
}
async function syncCooTaskResults(claim:Claim,mission:any,output:MissionResult,heartbeat:LeaseHeartbeat):Promise<{complete:boolean;blockedCount:number;reason:string}>{
 const tasks=mission.input_context?.cooTasks;
 if(!Array.isArray(tasks)||tasks.length===0)return{complete:true,blockedCount:0,reason:""};
 const results=Array.isArray(output.task_results)?output.task_results:[];
 validateUniqueCooTaskResults(results);
 const byId=new Map(results.map(x=>[x.taskId,x]));
 if(byId.size!==tasks.length||tasks.some((x:any)=>!byId.has(x.id)))throw new Error("Le résultat de mission ne couvre pas toutes les tâches COO attendues.");
 let blockedCount=0;
 for(const task of tasks){
  const result=byId.get(task.id) as MissionTaskResult;
  if(!["done","in_progress","blocked"].includes(result.status))throw new Error("Statut de tâche invalide : "+task.id);
  const progress=Math.max(0,Math.min(100,Math.trunc(Number(result.progressPercent)||0)));
  if(result.status==="done"&&progress!==100)throw new Error("Une tâche déclarée terminée doit être à 100 % : "+task.id);
  if(result.status==="done"&&(!result.deliverable||result.deliverable.trim().length<20))throw new Error("Une tâche terminée doit fournir un livrable concret : "+task.id);
  if(result.status==="blocked"&&!result.blockedReason.trim())throw new Error("Une tâche bloquée doit avoir un motif : "+task.id);
  if(result.status==="blocked")blockedCount++;
 }
 await heartbeat.assertOwned();
 const applied=await db<any>("rpc/apply_coo_task_results_atomic",{
  method:"POST",headers:{Prefer:"return=representation"},
  body:JSON.stringify({p_workspace_id:claim.workspace_id,p_mission_id:claim.mission_id,p_lease_token:claim.lease_token,p_mission_result:output,p_task_results:results})
 });
 if(typeof applied?.complete!=="boolean")throw new Error("La transaction de synchronisation COO n'a pas retourné son état.");
 return{complete:applied.complete,blockedCount:Number(applied.blockedCount)||0,reason:String(applied.reason??"")};
}
async function ensureRetryTransitionEvent(claim:Claim,eventType:string,payload:Record<string,unknown>){
 const transitionId=String(payload.transitionId??"");
 if(!transitionId)throw new Error("Retry transition ID is required for audit evidence.");
 const existing=await db<any[]>("afe_agent_events?workspace_id=eq."+encodeURIComponent(claim.workspace_id)+"&mission_id=eq."+encodeURIComponent(claim.mission_id)+"&event_type=eq."+encodeURIComponent(eventType)+"&payload->>transitionId=eq."+encodeURIComponent(transitionId)+"&limit=1");
 if(existing.length)return;
 await db("afe_agent_events",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({
  workspace_id:claim.workspace_id,mission_id:claim.mission_id,agent_id:claim.agent_id,actor_type:"worker",event_type:eventType,payload
 })});
}
async function recordFailure(claim:Claim,error:unknown){
 const message=(error instanceof Error?error.message:String(error)).slice(0,3500);
 const classification=classifyRetryFailure(error);
 const current=await db<any[]>("afe_agent_missions?id=eq."+encodeURIComponent(claim.mission_id)+"&workspace_id=eq."+encodeURIComponent(claim.workspace_id)+"&lease_token=eq."+encodeURIComponent(claim.lease_token)+"&status=eq.running&select=attempt_count,max_attempts&limit=1");
 if(!current.length)return false;
 const attempt=Number(current[0].attempt_count)||claim.attempt_count;
 const maxAttempts=Math.max(1,Number(current[0].max_attempts)||3);
 const terminal=!classification.retryable||attempt>=maxAttempts;
 const delay=computeRetryDelaySeconds(attempt,900,classification.retryAfterSeconds);
 const scheduledDelay=Math.max(delay,5);
 const plannedRunAfter=terminal?new Date(Date.now()-1000).toISOString():new Date(Date.now()+scheduledDelay*1000).toISOString();
 const finalEventType=terminal?"mission.failed":"mission.retry_scheduled";
 const transitionId=createRetryTransitionId({workspaceId:claim.workspace_id,missionId:claim.mission_id,attempt,leaseToken:claim.lease_token,kind:"failure"});
 const auditPayload={transitionId,attempt,maxAttempts,error:message,failureCode:classification.code,retryable:classification.retryable,retryReason:classification.reason,next_delay_seconds:terminal?null:scheduledDelay,computed_delay_seconds:delay,retryAfterSeconds:classification.retryAfterSeconds??null,plannedStatus:terminal?"failed":"queued",plannedRunAfter,finalEventType};
 await ensureRetryTransitionEvent(claim,"mission.retry_transition_intent",auditPayload);
 const transition=await db<any>("rpc/record_afe_agent_mission_retry_transition_atomic",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({
  p_workspace_id:claim.workspace_id,p_mission_id:claim.mission_id,p_lease_token:claim.lease_token,p_attempt:attempt,
  p_next_status:terminal?"failed":"queued",p_failure_code:classification.code,p_failure_message:message,p_run_after:plannedRunAfter,
  p_event_type:finalEventType,p_event_payload:{...auditPayload,transitionCommitted:true}
 })});
 if(!transition?.committed){
  await ensureRetryTransitionEvent(claim,"mission.retry_transition_aborted",{...auditPayload,abortReason:transition?.reason??"atomic_transition_not_committed"});
  return false;
 }
 return !terminal;
}
async function recordIncompleteDeliberation(claim:Claim,deliberation:any):Promise<boolean>{
 const coverage=deliberation.coverage??{expected:0,completed:0,missing:[]};
 const message="Délibération incomplète : "+coverage.completed+"/"+coverage.expected+" contributions attendues; reprise nécessaire.";
 const current=await db<any[]>("afe_agent_missions?id=eq."+encodeURIComponent(claim.mission_id)+"&workspace_id=eq."+encodeURIComponent(claim.workspace_id)+"&lease_token=eq."+encodeURIComponent(claim.lease_token)+"&status=eq.running&select=attempt_count,max_attempts&limit=1");
 if(!current.length)return false;
 const attempt=Number(current[0].attempt_count)||claim.attempt_count;
 const maxAttempts=Math.max(1,Number(current[0].max_attempts)||3);
 const terminal=attempt>=maxAttempts;
 const delay=computeRetryDelaySeconds(attempt,900);
 const scheduledDelay=Math.max(delay,5);
 const plannedRunAfter=terminal?new Date(Date.now()-1000).toISOString():new Date(Date.now()+scheduledDelay*1000).toISOString();
 const finalEventType=terminal?"mission.failed":"mission.deliberation_incomplete";
 const transitionId=createRetryTransitionId({workspaceId:claim.workspace_id,missionId:claim.mission_id,attempt,leaseToken:claim.lease_token,kind:"deliberation_incomplete"});
 const auditPayload={transitionId,coverage,missing:coverage.missing??[],attempt,maxAttempts,terminal,retryable:!terminal,failureCode:"DELIBERATION_INCOMPLETE",next_delay_seconds:terminal?null:scheduledDelay,computed_delay_seconds:delay,plannedStatus:terminal?"failed":"queued",plannedRunAfter,finalEventType};
 await ensureRetryTransitionEvent(claim,"mission.retry_transition_intent",auditPayload);
 const transition=await db<any>("rpc/record_afe_agent_mission_retry_transition_atomic",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({
  p_workspace_id:claim.workspace_id,p_mission_id:claim.mission_id,p_lease_token:claim.lease_token,p_attempt:attempt,
  p_next_status:terminal?"failed":"queued",p_failure_code:"DELIBERATION_INCOMPLETE",p_failure_message:message,p_run_after:plannedRunAfter,
  p_event_type:finalEventType,p_event_payload:{...auditPayload,transitionCommitted:true}
 })});
 if(!transition?.committed){
  await ensureRetryTransitionEvent(claim,"mission.retry_transition_aborted",{...auditPayload,abortReason:transition?.reason??"atomic_transition_not_committed"});
  return false;
 }
 return !terminal;
}
const RETRY_AUDIT_SCAN_PAGE_SIZES = { intents: 50, relatedEvents: 100, missions: 100 } as const;
const RETRY_AUDIT_SCAN_MAX_ROWS = { intents: 250, relatedEvents: 1000, missions: 500 } as const;
async function fetchRetryAuditPage<T>(path:string,offset:number,limit:number,budget:RetryAuditScanQueryBudget,source:RetryAuditQuerySource):Promise<T[]>{
 budget.consume(source);
 const end=offset+limit-1;
 return db<T[]>(path,{headers:{"Range":offset+"-"+end,"Range-Unit":"items"}});
}
function chunkRetryAuditValues(values:string[],size:number):string[][]{
 const chunks:string[][]=[];
 for(let i=0;i<values.length;i+=size)chunks.push(values.slice(i,i+size));
 return chunks;
}
async function inspectRetryTransitionAuditGaps(){
 const budget=new RetryAuditScanQueryBudget();
 const scanStartedAt=new Date().toISOString();
 const cutoff=new Date(Date.parse(scanStartedAt)-24*60*60*1000).toISOString();
 const scanUpperBound=encodeURIComponent(scanStartedAt);
 const incomplete=(source:RetryAuditQuerySource,reason:string)=>({findings:[],incomplete:true,sources:[source],failureCode:reason,queryStats:budget.snapshot()});
 const intentPath="afe_agent_events?event_type=eq.mission.retry_transition_intent&created_at=gte."+encodeURIComponent(cutoff)+"&created_at=lte."+scanUpperBound+"&order=created_at.desc,id.desc&select=id,workspace_id,mission_id,payload";
 let intentScan;
 try{
  intentScan=await fetchBoundedPages((offset,limit)=>fetchRetryAuditPage<any>(intentPath,offset,limit,budget,"intents"),{pageSize:RETRY_AUDIT_SCAN_PAGE_SIZES.intents,maxRows:RETRY_AUDIT_SCAN_MAX_ROWS.intents});
 }catch(error){
  return incomplete("intents",error instanceof RetryAuditScanQueryBudgetExceeded?"query_budget_exhausted":"query_failed");
 }
 const intentBound=detectRetryAuditScanTruncation({intents:intentScan.rows.length,relatedEvents:0,missions:0});
 if(!intentScan.complete||intentBound.incomplete)return incomplete("intents","row_limit_reached");
 const intents=intentScan.rows;
 if(!intents.length)return {findings:[],incomplete:false,sources:[],failureCode:null,queryStats:budget.snapshot()};
 const missionIds=Array.from(new Set(intents.map(x=>String(x.mission_id)).filter(Boolean)));
 const workspaceIds=Array.from(new Set(intents.map(x=>String(x.workspace_id)).filter(Boolean)));
 if(!missionIds.length||!workspaceIds.length)return incomplete("intents","invalid_scope");
 const inList=(values:string[])=>"in.("+values.map(encodeURIComponent).join(",")+")";
 const missionChunks=chunkRetryAuditValues(missionIds,50);
 const workspaceChunks=chunkRetryAuditValues(workspaceIds,50);
 const related:any[]=[];
 for(const workspaceChunk of workspaceChunks){
  for(const missionChunk of missionChunks){
   const remaining=RETRY_AUDIT_SCAN_MAX_ROWS.relatedEvents-related.length;
   if(remaining<=0)return incomplete("related_events","row_limit_reached");
   const relatedPath="afe_agent_events?mission_id="+inList(missionChunk)+"&workspace_id="+inList(workspaceChunk)+"&event_type=in.(mission.retry_scheduled,mission.failed,mission.deliberation_incomplete,mission.retry_transition_aborted)&created_at=lte."+scanUpperBound+"&order=created_at.asc,id.asc&select=id,workspace_id,mission_id,event_type,payload";
   let page;
   try{
    page=await fetchBoundedPages((offset,limit)=>fetchRetryAuditPage<any>(relatedPath,offset,limit,budget,"related_events"),{pageSize:RETRY_AUDIT_SCAN_PAGE_SIZES.relatedEvents,maxRows:remaining});
   }catch(error){
    return incomplete("related_events",error instanceof RetryAuditScanQueryBudgetExceeded?"query_budget_exhausted":"query_failed");
   }
   related.push(...page.rows);
   const relatedBound=detectRetryAuditScanTruncation({intents:intents.length,relatedEvents:related.length,missions:0});
   if(!page.complete||relatedBound.incomplete)return incomplete("related_events","row_limit_reached");
  }
 }
 const missionRows:any[]=[];
 for(const workspaceChunk of workspaceChunks){
  for(const missionChunk of missionChunks){
   const remaining=RETRY_AUDIT_SCAN_MAX_ROWS.missions-missionRows.length;
   if(remaining<=0)return incomplete("missions","row_limit_reached");
   const missionPath="afe_agent_missions?id="+inList(missionChunk)+"&workspace_id="+inList(workspaceChunk)+"&order=id.asc&select=id,workspace_id,status,attempt_count,failure_code,run_after";
   let page;
   try{
    page=await fetchBoundedPages((offset,limit)=>fetchRetryAuditPage<any>(missionPath,offset,limit,budget,"missions"),{pageSize:RETRY_AUDIT_SCAN_PAGE_SIZES.missions,maxRows:remaining});
   }catch(error){
    return incomplete("missions",error instanceof RetryAuditScanQueryBudgetExceeded?"query_budget_exhausted":"query_failed");
   }
   missionRows.push(...page.rows);
   const missionBound=detectRetryAuditScanTruncation({intents:intents.length,relatedEvents:related.length,missions:missionRows.length});
   if(!page.complete||missionBound.incomplete)return incomplete("missions","row_limit_reached");
  }
 }
 const finalTypes=new Set(["mission.retry_scheduled","mission.failed","mission.deliberation_incomplete"]);
 const findings:any[]=[];
 const seenTransitions=new Set<string>();
 for(const intentEvent of intents){
  const payload=intentEvent.payload??{};
  const transitionId=String(payload.transitionId??"");
  if(!transitionId||seenTransitions.has(transitionId))continue;
  seenTransitions.add(transitionId);
  const matching=related.filter(e=>e.workspace_id===intentEvent.workspace_id&&e.mission_id===intentEvent.mission_id&&String(e.payload?.transitionId??"")===transitionId);
  if(matching.some(e=>finalTypes.has(e.event_type)||e.event_type==="mission.retry_transition_aborted"))continue;
  const mission=missionRows.find(m=>m.workspace_id===intentEvent.workspace_id&&m.id===intentEvent.mission_id);
  const state=classifyRetryTransitionState(payload,mission);
  if(state==="not_committed")continue;
  findings.push({transitionId,missionId:intentEvent.mission_id,workspaceId:intentEvent.workspace_id,attempt:payload.attempt,failureCode:payload.failureCode,state,plannedStatus:payload.plannedStatus,observedStatus:mission?.status??"missing"});
 }
 return {findings,incomplete:false,sources:[],failureCode:null,queryStats:budget.snapshot()};
}
async function inspectLeaseRecoveryState(){
 const startedAt=Date.now();
 const evidence=await fetchBoundedLeaseRecoveryEvidence(async path=>await db<any[]>(path));
 const anomalies=reconcileLeaseRecoveryEvidence(evidence.missions,evidence.events,{eventsLimitReached:evidence.eventsLimitReached,missionsLimitReached:evidence.missionsLimitReached});
 const summary=summarizeLeaseRecoveryScan({scannedEvents:evidence.events.length,scannedMissions:evidence.missions.length,anomalies,eventsLimitReached:evidence.eventsLimitReached,missionsLimitReached:evidence.missionsLimitReached,durationMs:Date.now()-startedAt});
 return{summary,anomalies};
}
export async function handleAgentWorker(req:any,res:any):Promise<boolean>{const path=new URL(req.url??"/","http://localhost").pathname;if(path!=="/internal/agent-worker")return false;const c=config();const auth=req.headers.authorization??"";const token=auth.startsWith("Bearer ")?auth.slice(7):"";if(!sameSecret(token,c.secret)){res.writeHead(401,{"Content-Type":"application/json"});res.end(JSON.stringify({error:"Unauthorized"}));return true;}if(!["GET","POST"].includes(req.method??"GET")){res.writeHead(405,{"Allow":"GET, POST"});res.end();return true;}if(!isCooWorkerExecutionAllowed(process.env.VERCEL_ENV,process.env.COO_PREVIEW_DB_ISOLATED)){res.writeHead(503,{"Content-Type":"application/json"});res.end(JSON.stringify({error:"Worker désactivé : isolation DB Preview/Development non confirmée.",code:"PREVIEW_DATABASE_ISOLATION_REQUIRED"}));return true;}let tick:WorkerTick|undefined;try{try{const auditScan=await inspectRetryTransitionAuditGaps();console.info("COO_RETRY_AUDIT_SCAN_SUMMARY",JSON.stringify({queryCount:auditScan.queryStats.total,queryBudget:auditScan.queryStats.limit,queryCounts:auditScan.queryStats.bySource,incomplete:auditScan.incomplete,sources:auditScan.sources,failureCode:auditScan.failureCode??null}));if(auditScan.incomplete)console.warn("COO_RETRY_AUDIT_SCAN_INCOMPLETE",JSON.stringify({sources:auditScan.sources,reason:auditScan.failureCode??"scan_incomplete"}));const auditGaps=auditScan.findings;if(auditGaps.length)console.warn("COO_RETRY_AUDIT_GAP",JSON.stringify({count:auditGaps.length,missingMissionCount:auditGaps.filter(g=>g.observedStatus==="missing").length,divergedCount:auditGaps.filter(g=>g.state==="diverged").length}));}catch{console.warn("COO_RETRY_AUDIT_SCAN_FAILED",JSON.stringify({error:"scan_failed"}));}try{const recoveryScan=await inspectLeaseRecoveryState();console.info("COO_LEASE_RECOVERY_SCAN_SUMMARY",JSON.stringify(recoveryScan.summary));if(recoveryScan.anomalies.length)console.warn("COO_LEASE_RECOVERY_RECONCILIATION",JSON.stringify({anomalyCount:recoveryScan.summary.anomalyCount,anomalyCounts:recoveryScan.summary.anomalyCounts,criticalCount:recoveryScan.anomalies.filter(a=>a.severity==="critical").length,warningCount:recoveryScan.anomalies.filter(a=>a.severity==="warning").length}));}catch(recoveryScanError){console.warn("COO_LEASE_RECOVERY_SCAN_FAILED",recoveryScanError instanceof Error?recoveryScanError.message:"unknown error");}tick=await beginWorkerTick("agent-worker-cron");const reaped=await db<number>("rpc/reap_expired_afe_agent_mission_leases",{method:"POST",body:JSON.stringify({p_workspace_id:null,p_batch_size:50})});tick.reapedCount=Number(reaped)||0;const dispatched=await db<number>("rpc/dispatch_afe_agent_messages",{method:"POST",body:JSON.stringify({p_limit:10})});tick.dispatchedCount=Number(dispatched)||0;const claims=await db<Claim[]>("rpc/claim_afe_agent_mission",{method:"POST",body:JSON.stringify({p_lease_seconds:180})});const claim=claims?.[0];if(!claim){await finishWorkerTick(tick,"idle");res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({claimed:false,reaped:tick.reapedCount,dispatchedMessages:tick.dispatchedCount}));return true;}const heartbeat=startLeaseHeartbeat(claim,tick.id);try{const [missions,agents]=await Promise.all([db<any[]>("afe_agent_missions?id=eq."+encodeURIComponent(claim.mission_id)+"&workspace_id=eq."+encodeURIComponent(claim.workspace_id)+"&limit=1"),db<any[]>("afe_agents?id=eq."+encodeURIComponent(claim.agent_id)+"&workspace_id=eq."+encodeURIComponent(claim.workspace_id)+"&limit=1")]);const mission=missions[0],agent=agents[0];if(!mission||!agent||agent.status!=="active")throw new Error("Agent ou mission indisponible.");const provider=agent.model_provider==="gemini"?"gemini":"openai";const model=agent.model_id||(provider==="gemini"?(process.env.GEMINI_MODEL||"gemini-3.8-flash"):(process.env.OPENAI_MODEL||"gpt-4.1-mini"));const output=await callModel<MissionResult>({provider,model,schemaName:"afe_agent_mission_result",system:agent.mandate+"\n\n"+(agent.system_instructions??"")+"\n\nTu es un agent spécialisé AFE-CI. Tu analyses et produis un livrable de qualité. Tu n'exécutes aucune action externe, financière, juridique ou irréversible. Distingue faits, hypothèses et recommandations. Tu dois fournir une synthèse substantielle, une analyse argumentée et au moins un livrable concret décrivant un résultat vérifiable. Si le contexte contient cooTasks, tu dois produire exactement un task_result par taskId, avec un champ deliverable concret pour chaque tâche. Ne marque une tâche done que si son livrable est réellement fourni; sinon indique in_progress ou blocked avec un motif précis. Si aucune cooTasks n'est fournie, retourne task_results vide.",prompt:"MISSION : "+mission.title+"\nOBJECTIF : "+mission.objective+"\nCONTEXTE JSON : "+JSON.stringify(mission.input_context??{}),schema:missionResultSchema});const deliberation=await runMissionDeliberation(mission,agent);if(deliberation){(output as any).deliberation=deliberation;if(deliberation.status==="incomplete"){await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});await recordIncompleteDeliberation(claim,deliberation);await finishWorkerTick(tick!,"retry_scheduled",{missionId:claim.mission_id});res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({claimed:true,completed:false,missionId:claim.mission_id,retryScheduled:true,reason:"DELIBERATION_INCOMPLETE",coverage:deliberation.coverage}));return true;}}validateMissionDeliverables(output);await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});await recordMissionDeliverables(claim,output);await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});const reviewReport=await recordMissionReview(claim,mission,output,provider);await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});const taskSync=await syncCooTaskResults(claim,mission,output,heartbeat);if(!taskSync.complete){await finishWorkerTick(tick!,"paused",{missionId:claim.mission_id});res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({claimed:true,completed:false,missionId:claim.mission_id,paused:true,blockedTasks:taskSync.blockedCount,reason:taskSync.reason}));return true;}await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});const pendingResult={...output,coo_review:{status:"pending",closureEligible:false,independentReview:reviewReport,submittedAt:new Date().toISOString()}};const saved=await db<any[]>("afe_agent_missions?id=eq."+encodeURIComponent(claim.mission_id)+"&workspace_id=eq."+encodeURIComponent(claim.workspace_id)+"&lease_token=eq."+encodeURIComponent(claim.lease_token)+"&status=eq.running&lease_expires_at=gt."+encodeURIComponent(new Date().toISOString()),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"paused",result:pendingResult,progress_percent:100,blocked_reason:"Livrables soumis — validation indépendante et décision COO requises avant clôture.",lease_token:null,lease_expires_at:null,updated_at:new Date().toISOString()})});if(!saved?.length)throw new Error("Lease périmé : le dossier de revue COO n'a pas été enregistré.");await db("afe_agent_events",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({workspace_id:claim.workspace_id,mission_id:claim.mission_id,agent_id:claim.agent_id,actor_type:"worker",event_type:"mission.awaiting_coo_validation",payload:{reviewStatus:"pending",closureEligible:false,deliverableCount:output.deliverables.length,taskCount:output.task_results.length}})});await finishWorkerTick(tick!,"awaiting_validation",{missionId:claim.mission_id});res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({claimed:true,completed:false,awaitingCooValidation:true,missionId:claim.mission_id,result:pendingResult}));return true;}catch(error){const retryScheduled=await recordFailure(claim,error);await finishWorkerTick(tick!,retryScheduled?"retry_scheduled":"failed",{missionId:claim.mission_id,error:error instanceof Error?error.message:"Erreur d’exécution"});res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({claimed:true,completed:false,missionId:claim.mission_id,retryScheduled,error:error instanceof Error?error.message:"Erreur d’exécution"}));return true;}finally{heartbeat.stop();}}catch(error){if(tick)await finishWorkerTick(tick,"failed",{error:error instanceof Error?error.message:"Worker unavailable"});res.writeHead(503,{"Content-Type":"application/json"});res.end(JSON.stringify({error:error instanceof Error?error.message:"Worker unavailable"}));return true;}}


// Authenticated application route calls this directly on the server after checking
// workspace admin membership. It never exposes AGENT_WORKER_SECRET to the browser.
export async function runAgentWorkerForWorkspace(workspaceId:string){
  if(!/^[0-9a-f-]{36}$/i.test(workspaceId))throw new Error("Invalid workspace id.");
  if(!isCooWorkerExecutionAllowed(process.env.VERCEL_ENV,process.env.COO_PREVIEW_DB_ISOLATED))throw new Error("PREVIEW_DATABASE_ISOLATION_REQUIRED: exécution COO bloquée tant que l'isolation DB Preview/Development n'est pas confirmée.");
  const reaped=await db<number>("rpc/reap_expired_afe_agent_mission_leases",{method:"POST",body:JSON.stringify({p_workspace_id:workspaceId,p_batch_size:25})});
  const dispatched=await db<number>("rpc/dispatch_afe_agent_messages_for_workspace",{
    method:"POST",body:JSON.stringify({p_workspace_id:workspaceId,p_limit:5})
  });
  const claims=await db<Claim[]>("rpc/claim_afe_agent_mission_for_workspace",{
    method:"POST",body:JSON.stringify({p_workspace_id:workspaceId,p_lease_seconds:180})
  });
  const claim=claims?.[0];
  if(!claim)return {claimed:false,dispatchedMessages:dispatched??0};
  const heartbeat=startLeaseHeartbeat(claim);
  try{
    const [missions,agents]=await Promise.all([
      db<any[]>("afe_agent_missions?id=eq."+encodeURIComponent(claim.mission_id)+"&workspace_id=eq."+encodeURIComponent(workspaceId)+"&limit=1"),
      db<any[]>("afe_agents?id=eq."+encodeURIComponent(claim.agent_id)+"&workspace_id=eq."+encodeURIComponent(workspaceId)+"&limit=1")
    ]);
    const mission=missions[0],agent=agents[0];
    if(!mission||!agent||agent.status!=="active")throw new Error("Agent ou mission indisponible.");
    const provider=agent.model_provider==="gemini"?"gemini":"openai";
    const model=agent.model_id||(provider==="gemini"?(process.env.GEMINI_MODEL||"gemini-3.8-flash"):(process.env.OPENAI_MODEL||"gpt-4.1-mini"));
    const output=await callModel<MissionResult>({
      provider,model,schemaName:"afe_agent_mission_result",
      system:agent.mandate+"\\n\\n"+(agent.system_instructions??"")+"\\n\\nTu es un agent spécialisé AFE-CI. Tu analyses et produis un livrable de qualité. Tu n'exécutes aucune action externe, financière, juridique ou irréversible. Distingue faits, hypothèses et recommandations. Si le contexte contient cooTasks, tu dois produire exactement un task_result par taskId. Ne marque une tâche done que si son livrable est réellement fourni; sinon indique in_progress ou blocked avec un motif précis. Si aucune cooTasks n'est fournie, retourne task_results vide.",
      prompt:"MISSION : "+mission.title+"\\nOBJECTIF : "+mission.objective+"\\nCONTEXTE JSON : "+JSON.stringify(mission.input_context??{}),
      schema:missionResultSchema
    });
    const deliberation=await runMissionDeliberation(mission,agent);if(deliberation){(output as any).deliberation=deliberation;if(deliberation.status==="incomplete"){await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});await recordIncompleteDeliberation(claim,deliberation);return {claimed:true,completed:false,missionId:claim.mission_id,dispatchedMessages:dispatched??0,retryScheduled:true,reason:"DELIBERATION_INCOMPLETE",coverage:deliberation.coverage};}}validateMissionDeliverables(output);await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});await recordMissionDeliverables(claim,output);await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});const reviewReport=await recordMissionReview(claim,mission,output,provider);await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});const taskSync=await syncCooTaskResults(claim,mission,output,heartbeat);if(!taskSync.complete)return {claimed:true,completed:false,missionId:claim.mission_id,dispatchedMessages:dispatched??0,paused:true,blockedTasks:taskSync.blockedCount,reason:taskSync.reason};await heartbeat.assertOwned();assertCooPublicationFence(claim,{missionId:claim.mission_id,workspaceId:claim.workspace_id,leaseToken:claim.lease_token});const pendingResult={...output,coo_review:{status:"pending",closureEligible:false,independentReview:reviewReport,submittedAt:new Date().toISOString()}};const saved=await db<any[]>("afe_agent_missions?id=eq."+encodeURIComponent(claim.mission_id)+"&workspace_id=eq."+encodeURIComponent(claim.workspace_id)+"&lease_token=eq."+encodeURIComponent(claim.lease_token)+"&status=eq.running&lease_expires_at=gt."+encodeURIComponent(new Date().toISOString()),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"paused",result:pendingResult,progress_percent:100,blocked_reason:"Livrables soumis — validation indépendante et décision COO requises avant clôture.",lease_token:null,lease_expires_at:null,updated_at:new Date().toISOString()})});if(!saved?.length)throw new Error("Lease périmé : le dossier de revue COO n'a pas été enregistré.");await db("afe_agent_events",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({workspace_id:claim.workspace_id,mission_id:claim.mission_id,agent_id:claim.agent_id,actor_type:"worker",event_type:"mission.awaiting_coo_validation",payload:{reviewStatus:"pending",closureEligible:false,deliverableCount:output.deliverables.length,taskCount:output.task_results.length}})});
    return {claimed:true,completed:false,awaitingCooValidation:true,missionId:claim.mission_id,dispatchedMessages:dispatched??0,result:pendingResult};
  }catch(error){
    const retryScheduled=await recordFailure(claim,error);
    return {claimed:true,completed:false,missionId:claim.mission_id,dispatchedMessages:dispatched??0,retryScheduled,error:error instanceof Error?error.message:"Erreur d’exécution"};
  } finally { heartbeat.stop(); }
}
