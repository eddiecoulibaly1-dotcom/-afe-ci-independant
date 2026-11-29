import { randomUUID, timingSafeEqual } from "node:crypto";
import { callModel, callModelExact } from "../providers.js";
import type { Provider } from "../types.js";
import { runMissionDeliberation } from "./orchestration.js";
import { reviewMissionEvidence } from "./review.js";
import { reviewMissionSemantics } from "./semantic-review.js";
import { classifyRetryFailure, computeRetryDelaySeconds } from "./retry-policy.js";
import { validateUniqueCooTaskResults, assertCooPublicationFence } from "../coo-idempotency.js";
import { verifyCommittedPublicationSnapshot } from "./publication-recovery.js";
import { classifyPublicationRecoveryOutcome } from "./publication-recovery-outcome.js";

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
 await db("afe_coo_worker_ticks?id=eq."+encodeURIComponent(tickId),{method:"¶»§q«^