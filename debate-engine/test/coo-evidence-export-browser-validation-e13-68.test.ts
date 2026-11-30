import test from "node:test";
import assert from "node:assert/strict";
import { validateCooEvidenceExportBrowserStructure } from "../src/coo-evidence-export-browser-validation.js";
import { readFileSync } from "node:fs";
const ref={source:"agent_event",id:"evt-1",decisionId:"decision-1",actorId:"actor-1",actorType:"agent",agentId:"agent-1",action:null,entityType:null,entityId:null,createdAt:"2026-11-29T20:00:00.000Z",matchStatus:"matched"};
const audit={...ref,source:"workspace_audit",id:"audit-1",actorType:null,agentId:null,action:"coo.orchestration.dg_decision",entityType:"coo_run",entityId:"run-1"};
const payload=()=>({schemaVersion:1,runId:"run-1",exportedAt:"2026-11-29T20:00:00.000Z",inventoryStatus:"consistent",coverageTruncated:false,orphanEvidenceTruncated:false,exportTruncated:false,decisionCount:1,decidedCount:1,totalEventEvidence:1,totalAuditEvidence:1,decisions:[{decisionId:"decision-1",label:"Decision one",decisionStatus:"approved",decision:"approve",required:true,decidedBy:"reviewer-1",decidedAt:"2026-11-29T20:00:00.000Z",evidenceStatus:"complete",evidence:[ref,audit],evidenceTruncated:false}],orphanEvents:[],orphanAuditRows:[]});
const manifest=(format="json",data=payload())=>({manifestVersion:1,scope:"workspace-scoped-run-inventory",runId:data.runId,format,filename:"report."+format,exportedAt:data.exportedAt,sha256:"a".repeat(64),byteLength:100,inventoryStatus:data.inventoryStatus,coverageTruncated:data.coverageTruncated,orphanEvidenceTruncated:data.orphanEvidenceTruncated,exportTruncated:data.exportTruncated,decisionCount:data.decisionCount,decidedCount:data.decidedCount,totalEventEvidence:data.totalEventEvidence,totalAuditEvidence:data.totalAuditEvidence});
const headers=["schemaVersion","runId","exportedAt","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionId","decisionLabel","decisionStatus","decision","required","decidedBy","decidedAt","evidenceSource","evidenceId","evidenceActorId","evidenceActorType","evidenceAgentId","evidenceAction","evidenceEntityType","evidenceEntityId","evidenceCreatedAt","evidenceMatchStatus","evidenceTruncated"];
const csvRow=(r)=>["1","run-1","2026-11-29T20:00:00.000Z","consistent","false","false","false","decision-1","Decision one","approved","approve","true","reviewer-1","2026-11-29T20:00:00.000Z",r.source,r.id,r.actorId,r.actorType,r.agentId,r.action,r.entityType,r.entityId,r.createdAt,r.matchStatus,"false"];
const csvText=(rows)=>headers.join(",")+"\r\n"+rows.map(r=>r.map(v=>/[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v).join(",")).join("\r\n")+"\r\n";
const orphanCsvRow=(r)=>{const row=csvRow(r);row[3]="inconsistent";row[7]="";row[8]="";row[9]="orphan";row[10]="";row[11]="";row[12]="";row[13]="";row[23]="orphan";row[24]="";return row;};
test("E13.68 browser-local JSON validation accepts complete paired evidence and explains trust limits",()=>{const p=payload(),m=manifest("json",p),r=validateCooEvidenceExportBrowserStructure("report.json",m,JSON.stringify(p));assert.equal(r.valid,true,r.errors.join("; "));assert.match(r.summary,/Authenticité non établie/);assert.equal(r.completeness,"complete")});
test("E13.68 browser-local JSON validation rejects unexpected keys, pending-state drift and count mismatch",()=>{const p=payload();p.decisions[0].decisionStatus="pending";p.decisions[0].decision="approve";p.notes="secret";const r=validateCooEvidenceExportBrowserStructure("report.json",manifest("json",p),JSON.stringify(p));assert.ok(r.errors.some(e=>e.includes("unexpected")));assert.ok(r.errors.some(e=>e.includes("pending-decision")));const c=payload();c.totalAuditEvidence=2;assert.ok(validateCooEvidenceExportBrowserStructure("report.json",manifest("json",c),JSON.stringify(c)).errors.some(e=>e.includes("evidence-count")))});
test("E13.68 browser-local CSV validation accepts paired rows and rejects metadata drift",()=>{const rows=[csvRow(ref),csvRow(audit)];rows[1][8]=rows[0][8];const m=manifest("csv",payload());assert.equal(validateCooEvidenceExportBrowserStructure("report.csv",m,csvText(rows)).valid,true);const bad=rows.map(r=>[...r]);bad[1][8]="changed";assert.ok(validateCooEvidenceExportBrowserStructure("report.csv",m,csvText(bad)).errors.some(e=>e.includes("decision-metadata")))});
test("E13.68 truncation is surfaced as limited and unsigned authenticity is never claimed",()=>{const p=payload();p.exportTruncated=true;p.totalEventEvidence=2;const r=validateCooEvidenceExportBrowserStructure("report.json",manifest("json",p),JSON.stringify(p));assert.equal(r.completeness,"limited");assert.match(r.summary,/Authenticité non établie/)});
test("E13.68 validator is wired into the COO verifier page without uploading files",()=>{const html=readFileSync(new URL("../src/coo-platform.ts",import.meta.url),"utf8");assert.ok(html.includes("validateCooEvidenceExportBrowserStructure.toString()"));assert.ok(html.includes("data-coo-evidence-verifier-result"));assert.ok(html.includes("cooValidateLocalExport(dataFile.name,manifest,content"))});

test("E13.74 JSON rejects a source evidence ID repeated in a decision and orphan inventory",()=>{const p=payload();p.inventoryStatus="inconsistent";p.orphanEvents=[{...ref,decisionId:null,matchStatus:"orphan"}];p.totalEventEvidence=2;const r=validateCooEvidenceExportBrowserStructure("report.json",manifest("json",p),JSON.stringify(p));assert.ok(r.errors.some(e=>e.includes("duplicate-evidence-id")),r.errors.join("; "))});
test("E13.74 CSV rejects a source evidence ID repeated across matched and orphan rows",()=>{const p=payload();p.inventoryStatus="inconsistent";p.totalEventEvidence=2;const rows=[csvRow(ref),csvRow(audit)];rows[1][8]=rows[0][8];rows.forEach(r=>r[3]="inconsistent");const orphan=csvRow(ref);orphan[3]="inconsistent";orphan[7]="";orphan[8]="";orphan[9]="orphan";orphan[10]="";orphan[11]="";orphan[12]="";orphan[13]="";orphan[23]="orphan";orphan[24]="";rows.push(orphan);const r=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(rows));assert.ok(r.errors.some(e=>e.includes("duplicate-evidence-id")),r.errors.join("; "))});
test("E13.75 CSV orphan rows require canonical UTC evidence timestamps",()=>{const p=payload();p.inventoryStatus="inconsistent";p.totalEventEvidence=2;p.totalAuditEvidence=1;const rows=[csvRow(ref),csvRow(audit),orphanCsvRow({...ref,id:"evt-orphan"})];rows.forEach(r=>r[3]="inconsistent");const m=manifest("csv",p);const validResult=validateCooEvidenceExportBrowserStructure("report.csv",m,csvText(rows));assert.equal(validResult.valid,true,validResult.errors.join("; "));for(const badTimestamp of ["","2026-11-29T20:00:00Z","2026-11-29T20:00:00.000+00:00","2026-02-30T20:00:00.000Z"]){const bad=rows.map(r=>[...r]);bad[2][22]=badTimestamp;const result=validateCooEvidenceExportBrowserStructure("report.csv",m,csvText(bad));assert.ok(result.errors.some(e=>e.includes("orphan-createdAt")),badTimestamp+":"+result.errors.join("; "));}});
test("E13.75 CSV orphan rows reject source-specific field drift",()=>{const p=payload();p.inventoryStatus="inconsistent";p.totalEventEvidence=2;p.totalAuditEvidence=2;const rows=[csvRow(ref),csvRow(audit),orphanCsvRow({...ref,id:"evt-orphan"}),orphanCsvRow({...audit,id:"audit-orphan"})];rows.forEach(r=>r[3]="inconsistent");const badAgent=rows.map(r=>[...r]);badAgent[2][19]="unexpected-action";assert.ok(validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(badAgent)).errors.some(e=>e.includes("orphan-agent-event-fields")));const badAudit=rows.map(r=>[...r]);badAudit[3][17]="unexpected-actor-type";assert.ok(validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(badAudit)).errors.some(e=>e.includes("orphan-audit-fields")));});
test("E13.75 CSV orphan rows reject decision metadata leakage",()=>{const p=payload();p.inventoryStatus="inconsistent";p.totalEventEvidence=2;p.totalAuditEvidence=1;const rows=[csvRow(ref),csvRow(audit),orphanCsvRow({...ref,id:"evt-orphan"})];rows.forEach(r=>r[3]="inconsistent");const bad=rows.map(r=>[...r]);bad[2][7]="decision-1";bad[2][11]="true";const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(bad));assert.ok(result.errors.some(e=>e.includes("orphan-fields")));});

test("E13.76 manifest and JSON payload exportedAt require canonical UTC milliseconds",()=>{for(const bad of ["","2026-11-29T20:00:00Z","2026-11-29T20:00:00.000+00:00","2026-02-30T20:00:00.000Z","2026-11-29T24:00:00.000Z"]){const p=payload();p.exportedAt=bad;const m=manifest("json",p);const r=validateCooEvidenceExportBrowserStructure("report.json",m,JSON.stringify(p));assert.ok(r.errors.includes("manifest:exportedAt"),bad+":"+r.errors.join("; "));assert.ok(r.errors.includes("payload:exportedAt"),bad+":"+r.errors.join("; "));}});
test("E13.76 JSON evidence createdAt timestamps are strict UTC",()=>{for(const bad of ["","2026-11-29T20:00:00Z","2026-11-29T20:00:00.000+00:00","2026-02-30T20:00:00.000Z"]){const p=payload();p.decisions[0].evidence[0].createdAt=bad;const r=validateCooEvidenceExportBrowserStructure("report.json",manifest("json",p),JSON.stringify(p));assert.ok(r.errors.some(e=>e.includes("decision[0].evidence[0]:createdAt")),bad+":"+r.errors.join("; "));}});
test("E13.76 JSON decidedAt timestamps are strict UTC",()=>{for(const bad of ["2026-11-29T20:00:00Z","2026-11-29T20:00:00.000+00:00","2026-02-30T20:00:00.000Z"]){const p=payload();p.decisions[0].decidedAt=bad;const r=validateCooEvidenceExportBrowserStructure("report.json",manifest("json",p),JSON.stringify(p));assert.ok(r.errors.some(e=>e.includes("decision[0]:decidedAt")),bad+":"+r.errors.join("; "));}});
test("E13.76 CSV timestamps require canonical UTC across export, decision, and evidence rows",()=>{const baseRows=[csvRow(ref),csvRow(audit)];baseRows[1][8]=baseRows[0][8];const m=manifest("csv",payload());for(const bad of ["","2026-11-29T20:00:00Z","2026-11-29T20:00:00.000+00:00","2026-02-30T20:00:00.000Z"]){const exportRows=baseRows.map(r=>[...r]);exportRows[0][2]=bad;const exportResult=validateCooEvidenceExportBrowserStructure("report.csv",m,csvText(exportRows));assert.ok(exportResult.errors.some(e=>e.includes("csv:row-2:exportedAt")),bad+":"+exportResult.errors.join("; "));const decisionRows=baseRows.map(r=>[...r]);decisionRows[0][13]=bad;const decisionResult=validateCooEvidenceExportBrowserStructure("report.csv",m,csvText(decisionRows));assert.ok(decisionResult.errors.some(e=>e.includes("csv:row-2:decision-state")),bad+":"+decisionResult.errors.join("; "));const evidenceRows=baseRows.map(r=>[...r]);evidenceRows[0][22]=bad;const evidenceResult=validateCooEvidenceExportBrowserStructure("report.csv",m,csvText(evidenceRows));assert.ok(evidenceResult.errors.some(e=>e.includes("csv:row-2:evidence-createdAt")),bad+":"+evidenceResult.errors.join("; "));}});
test("E13.76 canonical UTC timestamps still accept valid leap-day values",()=>{const p=payload();const leap="2024-02-29T20:00:00.000Z";p.exportedAt=leap;p.decisions[0].decidedAt=leap;p.decisions[0].evidence[0].createdAt=leap;p.decisions[0].evidence[1].createdAt=leap;const r=validateCooEvidenceExportBrowserStructure("report.json",manifest("json",p),JSON.stringify(p));assert.equal(r.valid,true,r.errors.join("; "));});


test("E13.77 CSV parser accepts escaped quotes, commas, and multiline quoted cells",()=>{
 const p=payload();
 const rows=[csvRow(ref),csvRow(audit)];
 const complexLabel='Decision, "quoted"\ncontinued';
 rows.forEach(row=>row[8]=complexLabel);
 const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(rows));
 assert.equal(result.valid,true,result.errors.join("; "));
});

test("E13.77 CSV parser rejects quotes in unquoted cells, trailing data after quotes, and unterminated fields",()=>{
 const p=payload();
 const base=csvText([csvRow(ref),csvRow(audit)]);
 const malformed=[
  {input:base.replace("Decision one",'Decision "one'),error:"csv:quote-position"},
  {input:base.replace("Decision one",'"Decision one"x'),error:"csv:after-quote"},
  {input:base.replace("Decision one",'"Decision one'),error:"csv:unterminated-quote"},
  {input:base.replace("Decision one",'"Decision one" '),error:"csv:after-quote"},
 ];
 for(const item of malformed){
  const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),item.input);
  assert.ok(result.errors.includes(item.error),`expected ${item.error}; got ${result.errors.join("; ")}`);
 }
});

test("E13.78 CSV accepts a leading BOM and CRLF, LF, or CR record separators",()=>{
 const p=payload(),rows=[csvRow(ref),csvRow(audit)];rows[1][8]=rows[0][8];
 const m=manifest("csv",p),base=csvText(rows);
 const variants=[
  {name:"BOM + CRLF + final newline",content:"\uFEFF"+base},
  {name:"LF without final newline",content:base.replace(/\r\n/g,"\n").replace(/\n$/,"")},
  {name:"CR-only separators",content:base.replace(/\r\n/g,"\r")},
 ];
 for(const variant of variants){const result=validateCooEvidenceExportBrowserStructure("report.csv",m,variant.content);assert.equal(result.valid,true,variant.name+": "+result.errors.join("; "));}
});
test("E13.78 BOM inside a data cell remains rejected instead of being stripped",()=>{
 const p=payload(),rows=[csvRow(ref),csvRow(audit)];rows.forEach(r=>r[8]="\uFEFFDecision one");
 const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(rows));
 assert.ok(result.errors.some(e=>e.includes("formula-risk")),result.errors.join("; "));
});

test("E13.79 CSV preserves CRLF inside quoted multiline cells while mixed CRLF, LF, and CR delimit records",()=>{
 const p=payload(),rows=[csvRow(ref),csvRow(audit)];rows[1][8]=rows[0][8];
 const multiline='Decision, "quoted"\r\ncontinued';
 rows.forEach(r=>r[8]=multiline);
 const encode=(v:string)=>/[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;
 const content=headers.join(",")+"\r\n"+rows[0].map(encode).join(",")+"\n"+rows[1].map(encode).join(",")+"\r";
 const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),content);
 assert.equal(result.valid,true,result.errors.join("; "));
});


const emptyInventoryPayload=()=>{const p=payload();p.decisions=[];p.decisionCount=0;p.decidedCount=0;p.totalEventEvidence=0;p.totalAuditEvidence=0;return p;};
test("E13.80 CSV rejects an empty file and accepts a header-only zero-inventory export",()=>{
 const p=emptyInventoryPayload(),m=manifest("csv",p);
 const empty=validateCooEvidenceExportBrowserStructure("report.csv",m,"");
 assert.ok(empty.errors.includes("csv:empty"),empty.errors.join("; "));
 for(const content of [headers.join(","),headers.join(",")+"\r\n"]){
  const r=validateCooEvidenceExportBrowserStructure("report.csv",m,content);
  assert.equal(r.valid,true,r.errors.join("; "));
 }
});
test("E13.80 CSV explicitly rejects blank records between rows and after a valid final record",()=>{
 const p=payload(),rows=[csvRow(ref),csvRow(audit)];rows[1][8]=rows[0][8];
 const encoded=rows.map(r=>r.map(v=>/[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v).join(","));
 const between=headers.join(",")+"\r\n"+encoded[0]+"\r\n\r\n"+encoded[1]+"\r\n";
 const middle=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),between);
 assert.ok(middle.errors.includes("csv:empty-record"),middle.errors.join("; "));
 const trailing=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(rows)+"\r\n");
 assert.ok(trailing.errors.includes("csv:empty-record"),trailing.errors.join("; "));
});
test("E13.80 CSV keeps empty cells valid in a pending decision row",()=>{
 const p=payload();p.decidedCount=0;p.totalEventEvidence=0;p.totalAuditEvidence=0;
 p.decisions[0].decisionStatus="pending";p.decisions[0].decision=null;p.decisions[0].decidedBy=null;p.decisions[0].decidedAt=null;p.decisions[0].evidenceStatus="pending";p.decisions[0].evidence=[];p.decisions[0].evidenceTruncated=false;
 const row=csvRow(ref);row[9]="pending";row[10]="";row[12]="";row[13]="";row[14]="";row[15]="";row[16]="";row[17]="";row[18]="";row[19]="";row[20]="";row[21]="";row[22]="";row[23]="";row[24]="false";
 const r=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText([row]));
 assert.equal(r.valid,true,r.errors.join("; "));
});
test("E13.80 CSV accepts a valid final record without a line terminator",()=>{
 const p=payload(),rows=[csvRow(ref),csvRow(audit)];rows[1][8]=rows[0][8];
 const content=csvText(rows).replace(/\r\n$/,"");
 const r=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),content);
 assert.equal(r.valid,true,r.errors.join("; "));
});

test("E13.81 CSV rejects leading C1 control characters in cells",()=>{
 const p=payload();
 for(const prefix of ["\u0085","\u0080","\u009f"]){
  const rows=[csvRow(ref),csvRow(audit)];rows.forEach(r=>r[8]=prefix+"=SUM(1,1)");
  const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(rows));
  assert.ok(result.errors.some(e=>e.includes("formula-risk")),JSON.stringify(prefix)+":"+result.errors.join("; "));
 }
});
test("E13.81 CSV formula-risk guard preserves anchored formula detection and safe punctuation",()=>{
 const p=payload();
 const safeRows=[csvRow(ref),csvRow(audit)];safeRows.forEach(r=>r[8]="Decision - one + two");
 const safe=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(safeRows));
 assert.equal(safe.valid,true,safe.errors.join("; "));
 for(const label of ["=SUM(1,1)"," +SUM(1,1)","-1","@SUM(1,1)"]){
  const rows=[csvRow(ref),csvRow(audit)];rows.forEach(r=>r[8]=label);
  const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText(rows));
  assert.ok(result.errors.some(e=>e.includes("formula-risk")),label+":"+result.errors.join("; "));
 }
});

const pendingCsvPayload=()=>{const p=payload();p.decidedCount=0;p.totalEventEvidence=0;p.totalAuditEvidence=0;p.decisions[0].decisionStatus="pending";p.decisions[0].decision=null;p.decisions[0].decidedBy=null;p.decisions[0].decidedAt=null;p.decisions[0].evidenceStatus="pending";p.decisions[0].evidence=[];p.decisions[0].evidenceTruncated=false;return p;};
const emptyEvidenceDecisionRow=(status="approved")=>{const row=csvRow(ref);row[9]=status;row[10]=status==="approved"?"approve":"reject";row[14]="";row[15]="";row[16]="";row[17]="";row[18]="";row[19]="";row[20]="";row[21]="";row[22]="";row[23]="";row[24]="false";return row;};
test("E13.82 CSV rejects duplicate pending decision rows",()=>{
 const p=pendingCsvPayload(),row=csvRow(ref);row[9]="pending";row[10]="";row[12]="";row[13]="";row[14]="";row[15]="";row[16]="";row[17]="";row[18]="";row[19]="";row[20]="";row[21]="";row[22]="";row[23]="";row[24]="false";
 const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText([row,[...row]]));
 assert.ok(result.errors.includes("csv:row-3:duplicate-pending-decision"),result.errors.join("; "));
});
test("E13.82 CSV allows one empty evidence row for missing-both but rejects repeated empty rows",()=>{
 const p=payload();p.inventoryStatus="inconsistent";p.totalEventEvidence=0;p.totalAuditEvidence=0;p.decisions[0].evidenceStatus="missing_both";p.decisions[0].evidence=[];
 const row=emptyEvidenceDecisionRow();row[3]="inconsistent";
 const single=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText([row]));
 assert.equal(single.valid,true,single.errors.join("; "));
 const repeated=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText([row,[...row]]));
 assert.ok(repeated.errors.includes("csv:row-3:duplicate-empty-evidence-row"),repeated.errors.join("; "));
});
test("E13.82 CSV rejects a decision with both empty and evidence rows",()=>{
 const p=payload();p.inventoryStatus="inconsistent";p.totalEventEvidence=1;p.totalAuditEvidence=0;p.decisions[0].evidenceStatus="missing_audit";p.decisions[0].evidence=[ref];
 const evidence=csvRow(ref);evidence[3]="inconsistent";
 const empty=emptyEvidenceDecisionRow();empty[3]="inconsistent";
 const result=validateCooEvidenceExportBrowserStructure("report.csv",manifest("csv",p),csvText([evidence,empty]));
 assert.ok(result.errors.includes("csv:empty-evidence-row-mixed:decision-1"),result.errors.join("; "));
});
