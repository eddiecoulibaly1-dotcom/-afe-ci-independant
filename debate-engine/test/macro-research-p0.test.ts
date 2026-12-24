import test from "node:test";
import assert from "node:assert/strict";
import { researchPublicData } from "../src/public-research.js";
import { parseDgfPage, discoverDgfPdf, retrieveDgfPdf } from "../src/public-sources.js";
import { auditClaims } from "../src/evidence.js";
import { decisionMode, macroDecision, macroGuidance } from "../src/decision-mode.js";
const now=new Date("2026-12-24T00:00:00Z");
const question="La politique économique de la Côte d’Ivoire : dette publique, PIB, inflation, fiscalité et emploi à l’horizon 2030 ?";
const html='<div><span>57,1 %</span><h3>Ratio d\'endettement</h3><p>Année 2025</p></div><div>58 061,1 md <b>PIB Nominal</b> Année 2025</div><div>14,7 % Taux de pression fiscale Année 2025</div>';
const json=(value:unknown)=>new Response(JSON.stringify(value),{headers:{"content-type":"application/json"}});
const htmlResponse=(value:string)=>new Response(value,{headers:{"content-type":"text/html; charset=utf-8"}});
test("DGF and FMI survive complete WDI outage; data are attributed with distinct coverage and projection",async()=>{
  const urls:string[]=[];
  const f:typeof fetch=async (input,init)=>{
    const u=new URL(String(input));urls.push(u.href);assert.equal(init?.redirect,"error");
    if(u.hostname==="api.worldbank.org")return new Response("error",{status:503});
    if(u.hostname==="web.dgf.gouv.ci")return htmlResponse(html);
    if(u.hostname==="www.dgf.gouv.ci")return htmlResponse('<a href="/fichiers/page-documents/interne/129/abc.pdf">pdf</a>');
    assert.equal(u.hostname,"www.imf.org");
    const code=u.pathname.split("/").at(-2)!;
    return json({values:{[code]:{CIV:{"2025":56,"2026":57,"2030":50},GHA:{"2025":999}}}});
  };
  const d=await researchPublicData(question,f,now);
  assert.equal(d.provider,"multi-source-public");assert.equal(d.status,"partial");
  assert.equal(d.observations.find(o=>o.indicator==="DGF.DEBT.RATIO")?.value,57.1);
  assert.equal(d.observations.find(o=>o.indicator==="DGF.GDP.NOMINAL")?.value,58061.1);
  assert.equal(d.observations.find(o=>o.indicator==="GGXWDG_NGDP"&&o.year===2030)?.nature,"projection");
  assert.equal(d.observations.find(o=>o.indicator==="GGXWDG_NGDP"&&o.year===2025)?.nature,"estimation_possible");
  assert.ok(!d.observations.some(o=>o.value===999));
  assert.equal(d.documents?.[0]?.status,"discovered");
  assert.ok(d.gaps.some(g=>g.includes("n’a pas été extrait")));
  assert.ok(urls.every(u=>!u.includes("politique")));
});
test("DGF parser does not invent data, rejects duplicate contradictory labels and executable text",()=>{
  const res=parseDgfPage(html+"<div>88 % Ratio d'endettement Année 2025</div><script>99 % Taux d'inflation Année 2025</script>","dette inflation pib",now);
  assert.ok(!res.observations.some(o=>o.indicator==="DGF.DEBT.RATIO"||o.indicator==="DGF.INFLATION"));
  assert.ok(res.gaps.some(g=>g.includes("contradictoires")));
  assert.equal(res.observations.find(o=>o.indicator==="DGF.GDP.NOMINAL")?.value,58061.1);
});
test("document discovery rejects foreign, credentialed, fake and query-bearing URLs",()=>{
  const res=discoverDgfPdf('<a href="https://evil.example/fichiers/page-documents/interne/1/x.pdf">fake</a><a href="https://www.dgf.gouv.ci@evil.example/fichiers/page-documents/interne/1/x.pdf">fake</a><a href="/fichiers/page-documents/interne/1/x.pdf?redirect=evil">fake</a><a href="/fichiers/page-documents/interne/1/good.pdf">ok</a>');
  assert.equal(res.length,1);assert.match(res[0]!.url,/good\.pdf$/);assert.equal(res[0]!.status,"discovered");
});
test("macro route does not activate poultry economics; explicit profitability remains financial",()=>{
  assert.equal(decisionMode(question),"macroeconomic");
  assert.equal(decisionMode("Rentabilité financière d’une ferme en Côte d’Ivoire"),"financial_comparison");
  assert.equal(decisionMode("Comparer les prix de vente et coûts d’achat en Côte d’Ivoire"),"financial_comparison");
  assert.match(macroGuidance(question),/emploi et qualité/);
});
test("fact cannot bypass audit in macro mode, forecast citation only verifies published projection",()=>{
  const claim={id:"c",type:"fact" as const,confidence:1,evidenceRequired:false,statement:"Dette future 0%",evidenceRefs:[]};
  assert.equal(auditClaims([claim],[],true).records[0]?.status,"unsupported");
});
test("macro verdict is conditional with data, abstains without data; no financial winner",()=>{
  const scorecard={buyerValue:80,sellerValue:80,coteDIvoireFit:80,marketplaceLiquidity:80,differentiation:80,trustFraud:80,technicalFeasibility:80,acquisition:80,monetization:80};
  const judge={status:"converged" as const,winner:"architect" as const,architectScore:90,redTeamScore:50,architectScorecard:scorecard,redTeamScorecard:scorecard,acceptedClaims:[],rejectedClaims:[],criticalDisagreements:[],decision:"Renforcer la productivité sous conditions.",rationale:[]};
  const evidence=auditClaims([]);
  const missing=macroDecision(judge,evidence,undefined,true);
  assert.equal(missing.status,"unresolved");assert.equal(missing.winner,"neither");
  const o=parseDgfPage(html,"dette",now).observations;
  const dossier={provider:"multi-source-public" as const,status:"partial" as const,observations:o,gaps:["Lacune"],retrievedAt:now.toISOString()};
  const conditional=macroDecision(judge,evidence,dossier,true);
  assert.equal(conditional.status,"provisional");assert.equal(conditional.winner,"neither");
  assert.match(conditional.decision,/Avis macroéconomique conditionnel/);assert.ok(conditional.tests?.includes("Lacune"));
});

test("bounded PDF retrieval records a digest but makes no content verification claim",async()=>{
  const doc=discoverDgfPdf('<a href="/fichiers/page-documents/interne/1/good.pdf">ok</a>')[0]!;
  const result=await retrieveDgfPdf(doc,async()=>new Response("%PDF-1.4\nsynthetic fixture",{headers:{"content-type":"application/pdf"}}),AbortSignal.timeout(1000),now);
  assert.equal(result.status,"retrieved");assert.match(result.sha256??"",/^[a-f0-9]{64}$/);
  const fake=await retrieveDgfPdf(doc,async()=>new Response("not a PDF",{headers:{"content-type":"application/pdf"}}),AbortSignal.timeout(1000),now);
  assert.equal(fake.status,"discovered");
  const oversized=await retrieveDgfPdf(doc,async()=>new Response("%PDF-"+ "x".repeat(4_000_001),{headers:{"content-type":"application/pdf"}}),AbortSignal.timeout(1000),now);
  assert.equal(oversized.status,"discovered");
});

test("fiscal balance uses IMF DataMapper WEO catalogue code, preserves negative values and dates",async()=>{
  const requested:string[]=[];
  const f:typeof fetch=async input=>{
    const url=new URL(String(input));requested.push(url.href);
    if(url.hostname==="api.worldbank.org")return json([{pages:1},[]]);
    if(url.hostname==="web.dgf.gouv.ci")return htmlResponse(html);
    if(url.hostname==="www.dgf.gouv.ci")return htmlResponse("");
    const code=url.pathname.split("/").at(-2)!;
    if(code==="GGXCNL_NGDP")return json({values:{GGXCNL_NGDP:{CIV:{"2025":-3,"2026":-2.9,"2030":-2.8},GHA:{"2025":999}}}});
    return json({values:{[code]:{CIV:{"2025":55}}}});
  };
  const d=await researchPublicData(question,f,now);
  assert.ok(requested.some(u=>u.includes("/GGXCNL_NGDP/CIV?")));
  assert.ok(!requested.some(u=>u.includes("GGXONLB_NGDP")));
  assert.deepEqual(d.observations.filter(o=>o.indicator==="GGXCNL_NGDP").map(o=>[o.year,o.value,o.nature]),[[2025,-3,"estimation_possible"],[2026,-2.9,"projection"],[2030,-2.8,"projection"]]);
  assert.ok(d.gaps.some(g=>g.includes("WDI — Dette")&&g.includes("ne remplacent pas automatiquement")));
  assert.ok(!d.gaps.some(g=>g.includes("FMI — Solde budgétaire")));
});
