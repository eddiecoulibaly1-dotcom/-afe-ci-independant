import test from "node:test";
import assert from "node:assert/strict";
import { observationRef,resolveObservationClaims,researchContext,type ResearchDossier,type PublicObservation } from "../src/public-research.js";
import {auditClaims} from "../src/evidence.js";
import {macroDecision} from "../src/decision-mode.js";
const o:PublicObservation={indicator:"TEST",country:"Côte d’Ivoire",year:2025,value:6,unit:"%",statement:"Côte d’Ivoire — indicateur fictif (2025) : 6 %.",url:"https://example.org/fixture",retrievedAt:"2026-12-24T00:00:00Z",nature:"projection"};
const d:ResearchDossier={provider:"multi-source-public",status:"partial",observations:[o],gaps:["Lacune"],retrievedAt:o.retrievedAt};
const claim={id:"c1",type:"fact" as const,confidence:0.9,evidenceRequired:true,statement:observationRef(o),evidenceRefs:[]};
test("reference resolves to the exact canonical publication and URL, not a generated paraphrase",()=>{
  const [c]=resolveObservationClaims([claim],d);
  assert.equal(c?.statement,o.statement);assert.deepEqual(c?.evidenceRefs,[o.url]);
  assert.equal(auditClaims([c!],d.observations,true).records[0]?.status,"supported");
  assert.match(researchContext(undefined,d),new RegExp(observationRef(o)));
  assert.notEqual(observationRef({...o,statement:o.statement.replace("6","60")}),observationRef(o));
  assert.notEqual(observationRef({...o,nature:"estimation_possible"}),observationRef(o));
});
test("forged, stale, appended, wrong-source and non-fact markers never become verified facts",()=>{
  for(const c of [{...claim,statement:claim.statement+" donc la dette est soutenable"},{...claim,statement:observationRef({...o,value:7})},{...claim,evidenceRefs:["https://evil.example"]},{...claim,type:"hypothesis" as const}]){
    const [r]=resolveObservationClaims([c],d);
    assert.deepEqual(r,c);assert.notEqual(auditClaims([r!],d.observations,true).records[0]?.status,"supported");
  }
  assert.deepEqual(resolveObservationClaims([claim]),[claim]);
});
test("macro decision removes duplicate label, exposes audit and does not accept unverified IDs",()=>{
  const scorecard={buyerValue:0,sellerValue:0,coteDIvoireFit:0,marketplaceLiquidity:0,differentiation:0,trustFraud:0,technicalFeasibility:0,acquisition:0,monetization:0};
  const judge={status:"provisional" as const,winner:"neither" as const,architectScore:0,redTeamScore:0,architectScorecard:scorecard,redTeamScorecard:scorecard,acceptedClaims:["c1"],rejectedClaims:[],criticalDisagreements:[],decision:"Avis macroéconomique conditionnel (aucun gagnant financier) : Avis macroéconomique conditionnel (aucun gagnant financier) : provisional",rationale:[]};
  const result=macroDecision(judge,auditClaims([claim],[],true),d,false);
  assert.equal(result.decision,"Avis macroéconomique conditionnel (aucun gagnant financier)");
  assert.deepEqual(result.acceptedClaims,[]);assert.equal(result.confidence,"low");assert.ok(result.nextRoundObjective);assert.match(result.rationale.join(" "),/0 publication/);
});

import {runDebate,runDebateAgentStep} from "../src/engine.js";
import type {Debate,DebateConfig} from "../src/types.js";
test("both orchestration paths resolve references before the Red Team and Judge see claims",async()=>{
  const cfg:DebateConfig={maxRounds:1,convergenceScore:85,architect:{provider:"openai",model:"fixture"},redTeam:{provider:"openai",model:"fixture"},judge:{provider:"openai",model:"fixture"}};
  const scorecard={buyerValue:50,sellerValue:50,coteDIvoireFit:50,marketplaceLiquidity:50,differentiation:50,trustFraud:50,technicalFeasibility:50,acquisition:50,monetization:50};
  const caller=async({schemaName,prompt}:{schemaName:string;prompt:string})=>{
    if(schemaName==="architect_proposal")return {position:"Diagnostic fictif",claims:[claim],assumptions:[],risks:[],alternatives:[],scoreExpected:50,nextTests:[]};
    assert.ok(prompt.includes(o.statement));
    if(schemaName==="red_team_critique")return {verdict:"accept",attacks:[],unresolvedQuestions:[]};
    assert.ok(prompt.includes("AUDIT DOCUMENTAIRE DU SERVEUR"));assert.ok(prompt.includes('"status": "supported"'));
    return {status:"provisional",winner:"neither",architectScore:50,redTeamScore:50,architectScorecard:scorecard,redTeamScorecard:scorecard,acceptedClaims:["c1"],rejectedClaims:[],criticalDisagreements:[],decision:"Diagnostic conditionnel",rationale:[]};
  };
  const q="Politique économique et PIB de la Côte d’Ivoire";
  const research=async()=>d;
  const full=await runDebate(q,undefined,cfg,caller as never,research);
  let durable:Debate={id:"fixture",question:q,rounds:[],status:"running",config:cfg};
  for(const role of ["architect","red_team","judge"] as const)durable=await runDebateAgentStep(durable,role,1,caller as never,research);
  for(const result of [full,durable]){
    assert.equal(result.rounds[0]?.architect.claims[0]?.statement,o.statement);
    assert.equal(result.finalDecision?.evidenceAudit?.records[0]?.status,"supported");
    assert.equal(result.finalDecision?.status,"provisional");
  }
});

test("exact unique canonical observation can recover a missing URL without approving an altered fact",()=>{
  const c={...claim,statement:o.statement,evidenceRefs:[]};
  const [bound]=resolveObservationClaims([c],d);
  assert.equal(auditClaims([bound!],d.observations,true).records[0]?.status,"supported");
  const altered={...c,statement:o.statement+" donc aucun risque"};
  const [notBound]=resolveObservationClaims([altered],d);
  const result=auditClaims([notBound!],d.observations,true);
  assert.equal(result.records[0]?.status,"unsupported");
  assert.ok(result.nextTests[0]?.includes("donc aucun risque"));
  const conflict={...d,observations:[o,{...o,url:"https://example.org/other"}]};
  assert.deepEqual(resolveObservationClaims([c],conflict),[c]);
});
