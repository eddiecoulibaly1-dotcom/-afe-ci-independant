import test from "node:test";
import assert from "node:assert/strict";
import { auditClaims } from "../src/evidence.js";
import { runDebate,runDebateAgentStep } from "../src/engine.js";
import type { Debate, DebateConfig, Claim, Proposal, Critique, JudgeDecision, Scorecard } from "../src/types.js";
import type {callModel} from "../src/providers.js";
const claim:Claim={id:"C1",statement:"Un chiffre annoncé sans vérification.",type:"fact",confidence:0.99,evidenceRequired:false,evidenceRefs:["https://www.gouv.ci/source-inexistante"]};
const cards=(n:number):Scorecard=>({buyerValue:n,sellerValue:n,coteDIvoireFit:n,marketplaceLiquidity:n,differentiation:n,trustFraud:n,technicalFeasibility:n,acquisition:n,monetization:n});
const proposal=(claims:Claim[]):Proposal=>({position:"Option A",claims,assumptions:[],risks:[],alternatives:[],scoreExpected:90,nextTests:[]});
const critique:Critique={verdict:"challenge",attacks:[],unresolvedQuestions:[]};
const judge:JudgeDecision={status:"converged",winner:"architect",architectScore:99,redTeamScore:10,architectScorecard:cards(99),redTeamScorecard:cards(10),acceptedClaims:["C1"],rejectedClaims:[],criticalDisagreements:[],decision:"Fait établi",rationale:[]};
const config:DebateConfig={maxRounds:1,convergenceScore:85,architect:{provider:"openai",model:"mock"},redTeam:{provider:"openai",model:"mock"},judge:{provider:"openai",model:"mock"}};
function caller(claims:Claim[],calls:string[]=[]):typeof callModel {
 return async <T>(args:Parameters<typeof callModel>[0]):Promise<T>=>{
   calls.push(args.schemaName);
   assert.match(args.system,/frontière de confiance, non déléguable/);
   return ({architect_proposal:proposal(claims),red_team_critique:critique,judge_decision:judge}[args.schemaName]) as T;
 };
}
test("a plausible source URL and evidenceRequired=false cannot certify a fact",()=>{
 const audit=auditClaims([claim]);assert.equal(audit.records[0].status,"unsupported");assert.equal(audit.records[0].confidence,0);assert.equal(audit.blocking,true);
});
test("duplicated claim ids and invalid confidence fail closed",()=>{
 assert.throws(()=>auditClaims([claim,claim]),/AGENT_KERNEL_DUPLICATE_CLAIM/);
 assert.throws(()=>auditClaims([{...claim,confidence:NaN}]),/AGENT_KERNEL_INVALID_CLAIM/);
});
test("legacy orchestration suspends when high impact references are absent",async()=>{
 const result=await runDebate("Quelle stratégie choisir ?",undefined,config,caller([{...claim,evidenceRefs:[]}]));
 assert.equal(result.status,"unresolved");assert.equal(result.finalDecision?.winner,"neither");
 assert.match(result.finalDecision!.decision,/Arbitrage suspendu/);
 assert.deepEqual(result.finalDecision?.acceptedClaims,[]);
});
test("declared references cannot make the final decision converged",async()=>{
 const result=await runDebate("Quelle stratégie choisir ?",undefined,config,caller([claim]));
 assert.equal(result.status,"provisional");assert.equal(result.finalDecision?.confidence,"low");
 assert.match(result.finalDecision!.decision,/conditionnelle/);
});
test("durable steps cannot skip Red Team or a prior round",async()=>{
 const d:Debate={id:"test",question:"Quelle stratégie ?",status:"running",rounds:[],config:{...config,maxRounds:2}};
 const calls:string[]=[];const call=caller([claim],calls);
 await assert.rejects(()=>runDebateAgentStep(d,"architect",2,call),/AGENT_KERNEL_PRIOR_ROUND_REQUIRED/);
 const a=await runDebateAgentStep(d,"architect",1,call);
 await assert.rejects(()=>runDebateAgentStep(a,"judge",1,call),/AGENT_KERNEL_RED_TEAM_REQUIRED/);
 assert.deepEqual(calls,["architect_proposal"]);
});
test("durable resume recomputes a forged or stale evidence audit",async()=>{
 const d:Debate={id:"test",question:"Quelle stratégie ?",status:"running",rounds:[],config};
 const call=caller([{...claim,evidenceRefs:[]}]);
 const a=await runDebateAgentStep(d,"architect",1,call);
 const r=await runDebateAgentStep(a,"red_team",1,call);
 r.rounds[0].evidenceAudit={records:[],unsupportedCriticalClaims:[],unsupportedHighImpactClaims:[],confidence:1,blocking:false,nextTests:[]};
 const final=await runDebateAgentStep(r,"judge",1,call);
 assert.equal(final.status,"unresolved");assert.equal(final.finalDecision?.winner,"neither");
 assert.equal(final.rounds[0].evidenceAudit?.blocking,true);
});
test("three rounds execute in strict order with no extra provider calls",async()=>{
 const calls:string[]=[];
 const d=await runDebate("Quelle stratégie ?",undefined,{...config,maxRounds:3},caller([claim],calls));
 assert.equal(d.rounds.length,3);assert.deepEqual(calls,Array.from({length:3},()=>["architect_proposal","red_team_critique","judge_decision"]).flat());
});
