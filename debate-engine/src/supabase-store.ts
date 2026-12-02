import type { Debate, DebateRound, JudgeDecision } from "./types.js";
import { selectMissingDebateEvidenceRows, debateEvidenceIdempotencyKey, isMissingDebateEvidenceIdempotencyColumn, withDebateSaveLock, type DebateEvidenceReplayRow } from "./evidence-idempotency.js";
import { debateEventIdempotencyKey, isMissingDebateEventIdempotencyColumn } from "./debate-event-idempotency.js";

function getConfig(){
  const url=process.env.SUPABASE_URL?.replace(/\/$/,"");
  const secretKey=process.env.SUPABASE_SECRET_KEY??process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!secretKey)return null;
  return{url,secretKey};
}

async function request<T>(path:string,init:RequestInit={}):Promise<T>{
  const config=getConfig();
  if(!config)throw new Error("Supabase persistence is not configured");
  const response=await fetch(`${config.url}/rest/v1/${path}`,{...init,headers:{apikey:config.secretKey,Authorization:`Bearer ${config.secretKey}`,"Content-Type":"application/json",...(init.headers??{})}});
  const text=await response.text();
  if(!response.ok)throw new Error(`Supabase ${response.status}: ${text}`);
  return text?JSON.parse(text) as T:undefined as T;
}

export function supabasePersistenceEnabled(){return Boolean(getConfig());}

export type DebateAgentRole = "architect" | "red_team" | "judge";
export interface DebateExecutionStep {
  id:string;
  debate_id:string;
  round_number:number;
  agent_role:DebateAgentRole;
  status:"pending"|"running"|"completed"|"failed";
  attempt_count:number;
  input_snapshot:Record<string,unknown>;
  output_payload:Record<string,unknown>|null;
  error_code:string|null;
  error_message:string|null;
  claim_token:string|null;
  lease_expires_at:string|null;
  started_at:string|null;
  completed_at:string|null;
  created_at:string;
  updated_at:string;
}

/** Atomically claims a step. Concurrent callers get null while a valid lease exists. */
export async function claimDebateExecutionStep(input:{
  debateId:string; roundNumber:number; agentRole:DebateAgentRole;
  inputSnapshot?:Record<string,unknown>; leaseSeconds?:number;
}):Promise<DebateExecutionStep|null>{
  const rows=await request<DebateExecutionStep[]>("rpc/claim_debate_execution_step",{
    method:"POST",body:JSON.stringify({
      p_debate_id:input.debateId,p_round_number:input.roundNumber,p_agent_role:input.agentRole,
      p_input_snapshot:input.inputSnapshot??{},p_lease_seconds:input.leaseSeconds??120
    })
  });
  return rows[0]??null;
}

/** Completes only if the caller still owns the current claim token. */
export async function completeDebateExecutionStep(stepId:string,claimToken:string,outputPayload:Record<string,unknown>):Promise<boolean>{
  return request<boolean>("rpc/complete_debate_execution_step",{
    method:"POST",body:JSON.stringify({p_step_id:stepId,p_claim_token:claimToken,p_output_payload:outputPayload})
  });
}

/** Marks failure only if the caller still owns the current claim token. */
export async function failDebateExecutionStep(stepId:string,claimToken:string,errorCode:string,errorMessage:string):Promise<boolean>{
  return request<boolean>("rpc/fail_debate_execution_step",{
    method:"POST",body:JSON.stringify({p_step_id:stepId,p_claim_token:claimToken,p_error_code:errorCode,p_error_message:errorMessage})
  });
}


/** Returns the durable execution journal for a debate, ordered by round and agent. */
export async function listDebateExecutionSteps(debateId:string):Promise<DebateExecutionStep[]>{
  return request<DebateExecutionStep[]>(`debate_execution_steps?debate_id=eq.${encodeURIComponent(debateId)}&select=*&order=round_number.asc,created_at.asc`);
}

const REQUIRED_DEBATE_TABLES=["debates","debate_rounds","debate_events","debate_execution_steps","debate_hypotheses","debate_evidence","debate_decisions","debate_profiles","debate_workspaces","debate_workspace_members","debate_shares","debate_share_links","notifications","admin_audit_log"];
export async function assertSupabaseSchemaReady():Promise<void>{
  const config=getConfig();
  if(!config)throw new Error("Supabase persistence is not configured");
  const checks=await Promise.all(REQUIRED_DEBATE_TABLES.map(async table=>{
    try{
      const response=await fetch(`${config.url}/rest/v1/${table}?select=*&limit=0`,{headers:{apikey:config.secretKey,Authorization:`Bearer ${config.secretKey}`}});
      return response.ok?null:table;
    }catch{return table;}
  }));
  const missing=checks.filter((table):table is string=>Boolean(table));
  if(missing.length)throw new Error(`Schéma Supabase incomplet : ${missing.join(", ")}. Appliquer les migrations AFE-CI Debate Engine avant de lancer un débat.`);
}

export async function saveDebateToSupabase(debate:Debate):Promise<void>{
  if(!debate.userId)throw new Error("Authenticated user is required");
  return withDebateSaveLock(debate.id,()=>saveDebateToSupabaseUnlocked(debate));
}

async function saveDebateToSupabaseUnlocked(debate:Debate):Promise<void>{
  let evidenceIdempotencyAvailable:boolean|null=null;
  let eventIdempotencyAvailable:boolean|null=null;
  await request("debates?on_conflict=id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({id:debate.id,user_id:debate.userId,workspace_id:debate.workspaceId??null,question:debate.question,context:debate.context??null,mode:"decision",status:debate.status,config:debate.config??{},final_decision:debate.finalDecision??null})});
  for(const round of debate.rounds){
    const roundRows=await request<Array<{id:string}>>("debate_rounds?on_conflict=debate_id%2Cround_number&select=id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=representation"},body:JSON.stringify({debate_id:debate.id,round_number:round.round,architect_proposal:round.architect,red_team_critique:round.redTeam,judge_decision:round.judge})});
    const roundId=roundRows[0]?.id;
    if(!roundId)throw new Error(`Supabase did not return round id for round ${round.round}`);
    const eventRows=[
      {debate_id:debate.id,round_id:roundId,event_type:"architect_proposal",actor:"architect",payload:round.architect},
      {debate_id:debate.id,round_id:roundId,event_type:"evidence_audit",actor:"evidence_engine",payload:round.evidenceAudit??{}},
      {debate_id:debate.id,round_id:roundId,event_type:"red_team_critique",actor:"red_team",payload:round.redTeam},
      {debate_id:debate.id,round_id:roundId,event_type:"judge_decision",actor:"judge",payload:round.judge}
    ];
    if(eventRows.length){
      if(eventIdempotencyAvailable===null){
        try{
          await request<unknown[]>("debate_events?select=idempotency_key&limit=0");
          eventIdempotencyAvailable=true;
        }catch(error){
          if(isMissingDebateEventIdempotencyColumn(error))eventIdempotencyAvailable=false;
          else throw error;
        }
      }
      if(eventIdempotencyAvailable){
        const idempotentEvents=eventRows.map(event=>({
          ...event,
          idempotency_key:debateEventIdempotencyKey(debate.id,roundId,event.event_type,event.actor)
        }));
        await request("debate_events?on_conflict=idempotency_key",{
          method:"POST",headers:{Prefer:"resolution=ignore-duplicates,return=minimal"},
          body:JSON.stringify(idempotentEvents)
        });
      }else{
        const existingEvents=await request<Array<{event_type:string;actor:string}>>(
          `debate_events?debate_id=eq.${encodeURIComponent(debate.id)}&round_id=eq.${encodeURIComponent(roundId)}&select=event_type,actor`
        );
        const existingTypes=new Set(existingEvents.map(event=>event.event_type+":"+event.actor));
        const missingEvents=eventRows.filter(event=>!existingTypes.has(event.event_type+":"+event.actor));
        if(missingEvents.length)await request("debate_events",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify(missingEvents)});
      }
    }
    if(round.evidenceAudit?.records.length){
      const evidenceRows=round.evidenceAudit.records.flatMap(record=>record.evidenceRefs.map(ref=>({debate_id:debate.id,round_id:roundId,kind:"source",title:`${record.claimId} evidence reference`,url:ref.startsWith("http://")||ref.startsWith("https://")?ref:null,excerpt:null,strength:Math.round(record.confidence*100),metadata:{claim_id:record.claimId,source_ref:ref,classification:record.classification,status:record.status,rationale:record.rationale}})));
      if(evidenceRows.length){
        if(evidenceIdempotencyAvailable===null){
          try{
            await request<unknown[]>("debate_evidence?select=idempotency_key&limit=0");
            evidenceIdempotencyAvailable=true;
          }catch(error){
            if(isMissingDebateEvidenceIdempotencyColumn(error))evidenceIdempotencyAvailable=false;
            else throw error;
          }
        }
        if(evidenceIdempotencyAvailable){
          const idempotentRows=evidenceRows.map(row=>({
            ...row,
            idempotency_key:debateEvidenceIdempotencyKey(
              roundId,String(row.metadata.claim_id),String(row.metadata.source_ref)
            )
          }));
          await request("debate_evidence?on_conflict=idempotency_key",{
            method:"POST",headers:{Prefer:"resolution=ignore-duplicates,return=minimal"},
            body:JSON.stringify(idempotentRows)
          });
        }else{
          const existingEvidence=await request<DebateEvidenceReplayRow[]>(`debate_evidence?debate_id=eq.${encodeURIComponent(debate.id)}&round_id=eq.${encodeURIComponent(roundId)}&select=round_id,url,metadata`);
          const missingEvidence=selectMissingDebateEvidenceRows(evidenceRows,existingEvidence);
          if(missingEvidence.length)await request("debate_evidence",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify(missingEvidence)});
        }
      }
    }
    const hypotheses=round.architect.claims.filter(c=>c.type==="hypothesis").map(c=>({debate_id:debate.id,statement:c.statement,status:"open",confidence:c.confidence,source_round:round.round}));
    if(hypotheses.length){
      const existing=await request<Array<{statement:string}>>(`debate_hypotheses?debate_id=eq.${encodeURIComponent(debate.id)}&source_round=eq.${round.round}&select=statement`);
      const known=new Set(existing.map(item=>item.statement));
      const missing=hypotheses.filter(item=>!known.has(item.statement));
      if(missing.length)await request("debate_hypotheses",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify(missing)});
    }
  }
  if(debate.finalDecision){
    const statement=debate.finalDecision.decision;
    const existing=await request<Array<{id:string}>>(`debate_decisions?debate_id=eq.${encodeURIComponent(debate.id)}&statement=eq.${encodeURIComponent(statement)}&select=id&limit=1`);
    if(!existing.length)await request("debate_decisions",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify({debate_id:debate.id,decision_type:debate.status==="converged"?"final":"unresolved",statement,score:Math.max(debate.finalDecision.architectScore,debate.finalDecision.redTeamScore),rationale:debate.finalDecision.rationale,status:debate.status==="converged"?"accepted":"needs_validation"})});
  }
}

type DebateRow=Omit<Debate,"rounds"|"finalDecision"|"userId"|"workspaceId">&{user_id?:string|null;workspace_id?:string|null;final_decision?:JudgeDecision|null;debate_rounds:Array<{round_number:number;architect_proposal:DebateRound["architect"];red_team_critique:DebateRound["redTeam"];judge_decision:DebateRound["judge"];created_at:string}>};
function normalizeRow(row:DebateRow):Debate{return{id:row.id,userId:row.user_id??undefined,workspaceId:row.workspace_id??null,question:row.question,context:row.context,status:row.status,config:row.config,finalDecision:row.final_decision??undefined,rounds:(row.debate_rounds??[]).sort((a,b)=>a.round_number-b.round_number).map(r=>({round:r.round_number,architect:r.architect_proposal,redTeam:r.red_team_critique,judge:r.judge_decision,createdAt:r.created_at}))};}

async function accessibleIds(userId:string){
  const memberships=await request<Array<{workspace_id:string}>>(`debate_workspace_members?user_id=eq.${encodeURIComponent(userId)}&select=workspace_id`);
  const shares=await request<Array<{debate_id:string}>>(`debate_shares?user_id=eq.${encodeURIComponent(userId)}&select=debate_id`);
  return {workspaceIds:[...new Set(memberships.map(m=>m.workspace_id))],shareIds:[...new Set(shares.map(s=>s.debate_id))]};
}

export async function listDebatesFromSupabase(userId:string){
  const {workspaceIds,shareIds}=await accessibleIds(userId);
  const own=await request<DebateRow[]>(`debates?select=*,debate_rounds(*)&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc`);
  const workspaceRows=workspaceIds.length?await request<DebateRow[]>(`debates?select=*,debate_rounds(*)&workspace_id=in.(${workspaceIds.join(",")})&order=created_at.desc`):[];
  const sharedRows=shareIds.length?await request<DebateRow[]>(`debates?select=*,debate_rounds(*)&id=in.(${shareIds.join(",")})&order=created_at.desc`):[];
  const map=new Map<string,Debate>();
  for(const row of [...own,...workspaceRows,...sharedRows])map.set(row.id,normalizeRow(row));
  return [...map.values()];
}

export async function getDebateFromSupabase(id:string,userId:string){
  const rows=await request<DebateRow[]>(`debates?select=*,debate_rounds(*)&id=eq.${encodeURIComponent(id)}&limit=1`);
  const row=rows[0];
  if(!row)return null;
  if(row.user_id===userId)return normalizeRow(row);
  if(row.workspace_id){const members=await request<Array<{user_id:string}>>(`debate_workspace_members?workspace_id=eq.${encodeURIComponent(row.workspace_id)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`);if(members[0])return normalizeRow(row);}
  const shares=await request<Array<{user_id:string}>>(`debate_shares?debate_id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`);
  return shares[0]?normalizeRow(row):null;
}
