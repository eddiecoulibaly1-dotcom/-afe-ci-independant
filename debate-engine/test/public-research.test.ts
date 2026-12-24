import assert from "node:assert/strict";
import test from "node:test";
import { researchPublicData, researchContext } from "../src/public-research.js";
import { auditClaims } from "../src/evidence.js";

const now = new Date("2026-12-24T00:00:00Z");
const question = "Croissance, PIB, dette, fiscalité, coût de la vie, industrialisation, emploi des jeunes et redistribution en Côte d’Ivoire ?";
const row = (value: unknown, change: Record<string, unknown> = {}) => ({
  indicator: { id: "NY.GDP.MKTP.KD.ZG", value: "untrusted text" },
  countryiso3code: "CIV", date: "2025", value, obs_status: "", ...change
});
const response = (rows: unknown[]) => new Response(JSON.stringify([{ pages: 1 }, rows]), { headers: { "Content-Type": "application/json" } });
test("discovers public indicators, validates country/date/indicator and cites exact observation", async () => {
  const fakeFetch: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://api.worldbank.org");
    assert.match(url.pathname, /CIV\/indicator\/.*GC.DOD.TOTL.GD.ZS/);
    assert.match(url.pathname, /SL.UEM.1524.ZS/);
    assert.equal(url.searchParams.get("source"), "2");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.headers && Object.keys(options.headers).length, 1);
    return response([row(0), row(4, {date:"2024"}), row(999,{countryiso3code:"GHA"}), row(666,{date:"2030"}), row(888,{date:"2026",obs_status:"F"}), row("5",{date:"2026"}), row(null,{date:"2026"}), row(12,{indicator:{id:"unrequested"}})]);
  };
  const d = await researchPublicData(question, fakeFetch, now);
  assert.equal(d.status,"partial");
  assert.deepEqual(d.observations.map(o=>[o.year,o.value]),[[2025,0],[2024,4]]);
  assert.match(d.observations[0]!.url,/date=2025$/);
  assert.equal(d.observations[0]!.retrievedAt,now.toISOString());
  assert.ok(d.gaps.some(g=>g.includes("Dette")));
  assert.ok(!researchContext(undefined,d).includes("untrusted text"));
});
test("spoofed claims, mismatched number and unverified references cannot pass", async () => {
  const d = await researchPublicData(question, async()=>response([row(6)]), now);
  const o=d.observations[0]!;
  const claim={id:"c",type:"fact" as const,confidence:1,evidenceRequired:true,statement:o.statement,evidenceRefs:[o.url]};
  assert.equal(auditClaims([claim],d.observations).records[0]?.status,"supported");
  const altered={...claim,id:"fake",statement:claim.statement.replace("6 %","60 %")};
  assert.equal(auditClaims([altered],d.observations).records[0]?.status,"unverified");
  assert.equal(auditClaims([{...claim,evidenceRefs:[o.url+"fake"]}],d.observations).records[0]?.status,"unverified");
  assert.equal(auditClaims([claim]).records[0]?.status,"unverified");
  assert.equal(auditClaims([claim,altered],d.observations).blocking,true);
  assert.equal(auditClaims([claim,altered],d.observations).confidence,0.4);
});
test("conflicting observations rejected, no fabricated replacement", async () => {
  const d = await researchPublicData(question, async()=>response([row(6),row(7)]), now);
  assert.equal(d.status,"unavailable"); assert.equal(d.observations.length,0);
  assert.ok(d.gaps.some(g=>g.includes("contradictoires")));
});
test("HTTP failures, non-JSON, oversize and malformed pagination are fail-closed", async () => {
  for(const f of [
    async()=>{throw Error("sensitive internal error");},
    async()=>new Response("{}",{status:429}),
    async()=>new Response("<html>error</html>"),
    async()=>new Response("X".repeat(513000),{headers:{"content-type":"application/json"}}),
    async()=>new Response(JSON.stringify([{pages:2},[row(9)]]),{headers:{"content-type":"application/json"}})
  ]){
    const d=await researchPublicData(question,f,now);
    assert.equal(d.status,"unavailable"); assert.deepEqual(d.observations,[]);
    assert.ok(!JSON.stringify(d).includes("sensitive internal error"));
  }
});
test("unrecognised or ambiguous subjects never trigger a misleading search",async()=>{
  const never=async()=>{assert.fail("unexpected network");};
  for(const q of ["Analyse ce poème", "Comparer les PIB du Ghana et du Sénégal"]){
    const d=await researchPublicData(q,never,now);
    assert.equal(d.status,"not_applicable");assert.deepEqual(d.observations,[]);
  }
});
test("old observations clearly marked, never interpreted as current",async()=>{
  const d=await researchPublicData(question,async()=>response([row(5,{date:"2017"})]),now);
  assert.equal(d.status,"partial");assert.ok(d.gaps.some(g=>g.includes("ancienne")));
});
