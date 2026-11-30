import test from "node:test";
import assert from "node:assert/strict";
import { fetchBoundedLeaseRecoveryEvidence } from "../src/autonomous-agents/coo-lease-recovery-scan.js";

const eventRow=(id:string,missionId:string)=>({id,workspace_id:"w",mission_id:missionId,event_type:"mission.lease_expired_retry_scheduled",payload:{},created_at:"2026-11-30T18:00:00.000Z"});
const missionRow=(id:string)=>({id,workspace_id:"w",status:"queued",attempt_count:1,max_attempts:3,failure_code:"WORKER_LEASE_EXPIRED",run_after:"2026-11-30T18:01:00.000Z",updated_at:"2026-11-30T18:00:00.000Z"});

test("E14.10: default scan is capped at two pages per evidence query",async()=>{
 const calls:string[]=[];
 const fetcher=async(path:string)=>{
  calls.push(path);
  if(path.startsWith("afe_agent_events")){
   const offset=Number(new URLSearchParams(path.split("?")[1]).get("offset"));
   return Array.from({length:100},(_,i)=>eventRow("e"+(offset+i),"m"+(offset+i)));
  }
  if(path.startsWith("afe_agent_missions?failure_code")){
   const offset=Number(new URLSearchParams(path.split("?")[1]).get("offset"));
   return Array.from({length:100},(_,i)=>missionRow("r"+(offset+i)));
  }
  if(path.startsWith("afe_agent_missions?id=in."))return [];
  throw new Error("unexpected path "+path);
 };
 const scan=await fetchBoundedLeaseRecoveryEvidence(fetcher,{});
 assert.equal(calls.filter(p=>p.startsWith("afe_agent_events")).length,2);
 assert.equal(calls.filter(p=>p.startsWith("afe_agent_missions?failure_code")).length,2);
 assert.ok(calls.some(p=>p.startsWith("afe_agent_events?")&&p.includes("offset=100")));
 assert.ok(calls.some(p=>p.startsWith("afe_agent_missions?failure_code")&&p.includes("offset=100")));
 assert.equal(scan.events.length,200);
 assert.equal(scan.missions.length,200);
 assert.equal(scan.eventsLimitReached,true);
 assert.equal(scan.missionsLimitReached,true);
});

test("E14.10: linked mission chunks are fetched concurrently and remain bounded",async()=>{
 let active=0,maxActive=0;
 const fetcher=async(path:string)=>{
  if(path.startsWith("afe_agent_events"))return [eventRow("e1","m1"),eventRow("e2","m2"),eventRow("e3","m3"),eventRow("e4","m4")];
  if(path.startsWith("afe_agent_missions?failure_code"))return [];
  if(path.startsWith("afe_agent_missions?id=in.")){
   active++;maxActive=Math.max(maxActive,active);
   await new Promise(resolve=>setTimeout(resolve,20));
   active--;
   return [];
  }
  throw new Error("unexpected path "+path);
 };
 await fetchBoundedLeaseRecoveryEvidence(fetcher,{pageSize:2,maxPages:2});
 assert.equal(maxActive,2);
});

test("E14.10: max-page configuration is clamped to three and truncation stays visible",async()=>{
 let eventPages=0,missionPages=0,linkedPages=0;
 const fetcher=async(path:string)=>{
  if(path.startsWith("afe_agent_events")){eventPages++;return [eventRow("e"+eventPages,"m"+eventPages)];}
  if(path.startsWith("afe_agent_missions?failure_code")){missionPages++;return [missionRow("r"+missionPages)];}
  if(path.startsWith("afe_agent_missions?id=in.")){linkedPages++;return [];}
  throw new Error("unexpected path "+path);
 };
 const scan=await fetchBoundedLeaseRecoveryEvidence(fetcher,{pageSize:1,maxPages:99});
 assert.equal(eventPages,3);
 assert.equal(missionPages,3);
 assert.equal(linkedPages,3);
 assert.equal(scan.eventsLimitReached,true);
 assert.equal(scan.missionsLimitReached,true);
});
