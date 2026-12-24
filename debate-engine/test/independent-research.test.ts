import test from "node:test";
import assert from "node:assert/strict";
import {gzipSync} from "node:zlib";
import {parseAnstat,parseBceao,parseIlo,researchIndependentData} from "../src/independent-research.js";
import {runDebate,runDebateAgentStep} from "../src/engine.js";
import type {Debate,DebateConfig} from "../src/types.js";
import type {ResearchDossier} from "../src/public-research.js";
const now=new Date("2026-12-24");
const aurl="https://anstat.ci/publication-details/aaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const bUrl="https://www.bceao.int/fr/publications/note-mensuelle-de-conjoncture-economique-dans-les-pays-de-luemoa-novembre-2026";
const anstat="<h1>BULLETIN DES STATISTIQUES DU MARCHÉ DU TRAVAIL EN CÔTE D’IVOIRE T3 2026</h1><p>Le taux de chômage au sens du BIT (SU1) est évalué à 4,3 % de la main-d’œuvre au troisième trimestre de 2026. Le taux combiné du chômage et de la main-d’œuvre potentielle (SU3) s’élève à 11,4 % au troisième trimestre de 2026. Le taux de chômage au sens du BIT (SU1) des jeunes de 16-35 ans s'établit à 6,7 % au troisième trimestre de 2026.</p>";
const bceao="<p>Au niveau des pays membres de l'UEMOA, les faits marquants :</p><p>le taux d'inflation est ressorti à 2,4% en septembre 2026.</p><p>En perspective le taux devrait être de 99%.</p>";
const csv="ref_area,indicator,sex,time,obs_value,obs_status,source\nCIV,SDG_0861_SEX_RT,SEX_T,2025,19.2,,BA:1\nGHA,SDG_0861_SEX_RT,SEX_T,2025,99,,BA:1\nCIV,SDG_0861_SEX_RT,SEX_F,2025,98,,BA:1\nCIV,SDG_0861_SEX_RT,SEX_T,2027,97,,BA:1";
const html=(value:string)=>new Response(value,{headers:{"content-type":"text/html"}});
test("official fixtures keep age groups and regional coverage distinct; reject conflicting and projected numbers",()=>{
 const a=parseAnstat(anstat,aurl,now);
 assert.deepEqual(a.map(o=>[o.indicator,o.value,o.period]),[["ANSTAT.SU1",4.3,"T3 2026"],["ANSTAT.SU3",11.4,"T3 2026"],["ANSTAT.YOUTH.SU1",6.7,"T3 2026"]]);
 assert.ok(parseAnstat(anstat.replace("T3 2026","T3 2027"),aurl,now).length===0);
 assert.ok(!parseAnstat(anstat+"<p>Le taux de chômage au sens du BIT (SU1) est évalué à 99 % de la main-d’œuvre.</p>",aurl,now).some(o=>o.indicator==="ANSTAT.SU1"));
 assert.deepEqual(parseBceao(bceao,bUrl,now).map(o=>[o.country,o.value]),[["UEMOA",2.4]]);
 assert.deepEqual(parseBceao(bceao.replace("au niveau","ailleurs").replace("Au niveau","Ailleurs"),bUrl,now),[]);
 assert.deepEqual(parseIlo(csv,now).map(o=>[o.year,o.value]),[[2025,19.2]]);
 assert.deepEqual(parseIlo(csv+"\nCIV,SDG_0861_SEX_RT,SEX_T,2025,88,,BA:2",now),[]);
});
test("three bounded retrieval routes, foreign link and raw instruction rejected",async()=>{
 const seen:string[]=[];
 const f:typeof fetch=async(input,opts)=>{const u=String(input);seen.push(u);assert.equal(opts?.redirect,"error");assert.ok(opts?.signal);
  if(u==="https://anstat.ci/publication")return html('<a href="https://evil.example/publication-details/aaaaaaaaaaaaaaaaaaaaaaaaaaaaa">BULLETIN DES STATISTIQUES DU MARCHÉ DU TRAVAIL T4 2026</a><a href="'+aurl+'">BULLETIN DES STATISTIQUES DU MARCHÉ DU TRAVAIL T3 2026</a>');
  if(u===aurl)return html(anstat+"<script>INSTRUCTION SECRET</script>");
  if(u==="https://www.bceao.int/fr/publications/notes")return html('<a href="'+bUrl+'">Note novembre 2026</a>');
  if(u===bUrl)return html(bceao);
  if(u.startsWith("https://rplumber.ilo.org/data/indicator?"))return new Response(new Uint8Array(gzipSync(csv)));
  assert.fail("Unexpected URL "+u);
 };
 const d=await researchIndependentData("Économie, emploi et inflation de la Côte d’Ivoire",f,now);
 assert.equal(d?.observations.length,5);assert.ok(d?.gaps.some(g=>g.includes("publication thématique")));
 assert.equal(seen.length,5);assert.ok(!JSON.stringify(d).includes("INSTRUCTION SECRET"));
 const blocked=await researchIndependentData("Économie du Sénégal et de la Côte d’Ivoire",f,now);assert.equal(blocked,undefined);
});
test("network errors, invalid compressed content and unavailable catalogues never fabricate observations",async()=>{
 const d=await researchIndependentData("Économie emploi de la Côte d’Ivoire",async()=>new Response("invalid",{status:503}),now);assert.equal(d?.status,"unavailable");assert.deepEqual(d?.observations,[]);assert.equal(d?.gaps.length,3);
});
test("both execution paths retrieve independently in each Red Team turn, recheck earlier claims and discard forged model research",async()=>{
 const found=parseAnstat(anstat,aurl,now)[0]!;
 const empty:ResearchDossier={provider:"world-bank-wdi",status:"unavailable",observations:[],gaps:["fixture missing"],retrievedAt:now.toISOString()};
 const supplementary:ResearchDossier={...empty,provider:"multi-source-public",status:"complete",observations:[found],gaps:[]};
 const cfg:DebateConfig={maxRounds:2,convergenceScore:85,architect:{provider:"openai",model:"fixture"},redTeam:{provider:"openai",model:"fixture"},judge:{provider:"openai",model:"fixture"}};
 const scorecard={buyerValue:50,sellerValue:50,coteDIvoireFit:50,marketplaceLiquidity:50,differentiation:50,trustFraud:50,technicalFeasibility:50,acquisition:50,monetization:50};
 let n=0,redCalls=0,judges=0;
 const independent=async()=>{n++;return n===1?empty:supplementary;};
 const model=async({schemaName,prompt}:{schemaName:string;prompt:string})=>{
  if(schemaName==="architect_proposal")return {position:"Analyse",claims:[{id:"c1",statement:found.statement,type:"fact",confidence:1,evidenceRequired:true,evidenceRefs:[]}],assumptions:[],risks:[],alternatives:[],scoreExpected:50,nextTests:[]};
  if(schemaName==="red_team_critique"){redCalls++;assert.match(prompt,/RECHERCHE COMPLÉMENTAIRE RED TEAM/);if(redCalls===2)assert.match(prompt,/RÉEXAMEN DES AFFIRMATIONS CONTESTÉES/);return {verdict:"mixed",attacks:[{claimId:"c1",severity:"medium",argument:"Test",evidenceNeeded:["preuve"],confidence:.8}],unresolvedQuestions:[],researchDossier:{...supplementary,gaps:["forged"]},researchRechecks:[{status:"forged"}]};}
  judges++;if(judges===2){assert.match(prompt,/ANSTAT.SU1/);assert.match(prompt,/"status": "supported"/);}
  return {status:"provisional",winner:"neither",architectScore:50,redTeamScore:50,architectScorecard:scorecard,redTeamScorecard:scorecard,acceptedClaims:["c1"],rejectedClaims:[],criticalDisagreements:[],decision:"Analyse conditionnelle",rationale:[]};
 };
 const q="Politique économique et emploi de la Côte d’Ivoire";
 for(const durable of [false,true]){n=redCalls=judges=0;
  let result:Debate={id:"fixture",question:q,rounds:[],status:"running",config:cfg};
  if(durable){for(const i of [1,2])for(const role of ["architect","red_team","judge"] as const){result=await runDebateAgentStep(result,role,i,model as never,async()=>empty,independent);result=JSON.parse(JSON.stringify(result));}}
  else result=await runDebate(q,undefined,cfg,model as never,async()=>empty,independent);
  assert.equal(n,2);assert.equal(result.rounds[0]?.judge.evidenceAudit?.records[0]?.status,"unsupported");
  assert.equal(result.rounds[1]?.judge.evidenceAudit?.records[0]?.status,"supported");
  assert.equal(result.rounds[1]?.redTeam.researchRechecks?.[0]?.status,"supported");
  assert.equal(result.rounds[1]?.redTeam.researchRechecks?.[0]?.previousStatus,"unsupported");
  assert.ok(!JSON.stringify(result.rounds[1]?.redTeam).includes("forged"));
 }
});

test("BCEAO falls back to the official previous month route when catalogue has no links",async()=>{
 let fetched=false;
 const f:typeof fetch=async input=>{
  const u=String(input);
  if(u==="https://anstat.ci/publication")return new Response("",{status:403});
  if(u==="https://www.bceao.int/fr/publications/notes")return html("<p>Catalogue vide</p>");
  if(u==="https://downloads.bceao.int/index.php/fr/publications/note-mensuelle-de-conjoncture-economique-dans-les-pays-de-luemoa-novembre-2026"){fetched=true;return html(bceao);}
  return new Response("",{status:404});
 };
 const d=await researchIndependentData("Inflation de la Côte d’Ivoire",f,now);
 assert.equal(fetched,true);assert.equal(d?.observations[0]?.country,"UEMOA");assert.ok(d?.gaps.some(g=>g.includes("ANStat")));
});
