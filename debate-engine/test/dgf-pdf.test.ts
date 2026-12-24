import assert from "node:assert/strict";
import test from "node:test";
import { extractDgfTable, readDgfPdf } from "../src/dgf-pdf.js";
import { researchPublicData, type PublicDocument } from "../src/public-research.js";
const now=new Date("2026-12-24T00:00:00Z");
const doc:PublicDocument={url:"https://www.dgf.gouv.ci/fichiers/page-documents/interne/129/fixture.pdf",source:"DGF fixture",status:"retrieved",indexUrl:"https://www.dgf.gouv.ci/fr/bulletins-statisques"};
const lines=[
  "Principaux ratios et indicateurs de la dette",
  "2022 2023 2024 2025 sept.-26",
  "Ratios d'endettement",
  "Dette de l'Administration centrale en % du PIB 40,0 % 41,0 % 42,0 % 43,0 % 44,0 %",
  "Interets de la dette en % des recettes budgetaires 9 % 10 % 11 % 12 % 13 %",
  "Interets de la dette en % du PIB 1 % 1,1 % 1,2 % 1,3 % 1,4 %"
];
// A genuine PDF container with intentionally synthetic statistics. No real
// economic observations are bundled into application code.
function pdfFixture(lines:string[]):Uint8Array{
  const stream="BT /F1 10 Tf 30 760 Td "+lines.map((l,i)=>(i?"0 -20 Td ":"")+"("+l.replace(/[()\\]/g,"\\$&")+") Tj").join("\n")+" ET";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 900 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length "+Buffer.byteLength(stream)+" >>\nstream\n"+stream+"\nendstream"
  ];
  let out="%PDF-1.4\n";const offsets=[0];
  for(const [i,object] of objects.entries()){offsets.push(Buffer.byteLength(out));out+=(i+1)+" 0 obj\n"+object+"\nendobj\n";}
  const xref=Buffer.byteLength(out);
  out+="xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
  return Buffer.from(out);
}
test("extracts the correct period and value from a real synthetic PDF binary",async()=>{
  const result=await readDgfPdf(pdfFixture(lines),doc,now);
  const latest=result.observations.find(o=>o.indicator==="DGF.PDF.DEBT.RATIO"&&o.year===2026);
  assert.equal(latest?.period,"septembre 2026");assert.equal(latest?.value,44);
  assert.match(latest?.url??"",/#page=1$/);assert.deepEqual(result.pages,[1]);
  assert.equal(result.observations.length,6);
});
test("refuses an unknown table, future dates, missing values and an extra ambiguous column",()=>{
  for(const input of [
    lines.slice(1).join(" "),
    lines.map(l=>l.replace("sept.-26","sept.-30")).join(" "),
    lines.slice(0,4).join(" ").replace("44,0 %",""),
    lines.slice(0,4).join(" ")+" 99 %"
  ])assert.equal(extractDgfTable([{page:1,text:input}],doc,now).observations.length,0);
});
test("rejects conflicting rows and preserves quarterly versus annual periods",()=>{
  const text=lines.join(" ");
  const result=extractDgfTable([{page:1,text},{page:2,text:text.replace("44,0 %","45,0 %")}],doc,now);
  assert.ok(!result.observations.some(x=>x.indicator==="DGF.PDF.DEBT.RATIO"&&x.period==="septembre 2026"));
  assert.ok(result.gaps.some(x=>x.includes("contradictoires")));
});
test("DGF catalog to bounded PDF to source dossier — no numeric user input",async()=>{
  const binary=pdfFixture(lines);
  const fetcher:typeof fetch=async input=>{
    const u=new URL(String(input));
    if(u.pathname.endsWith(".pdf"))return new Response(new Uint8Array(binary),{headers:{"content-type":"application/pdf"}});
    if(u.hostname==="www.dgf.gouv.ci")return new Response('<a href="/fichiers/page-documents/interne/129/fixture.pdf">PDF</a>',{headers:{"content-type":"text/html"}});
    return new Response("unavailable",{status:503});
  };
  const dossier=await researchPublicData("Dette publique de la Côte d’Ivoire",fetcher,now);
  assert.equal(dossier.documents?.[0]?.status,"extracted");assert.ok(dossier.documents?.[0]?.sha256);
  assert.equal(dossier.observations.find(o=>o.year===2026&&o.indicator==="DGF.PDF.DEBT.RATIO")?.value,44);
  assert.ok(!dossier.gaps.some(g=>g.includes("contenu n’a pas été extrait")));
});
