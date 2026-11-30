import test from "node:test";
import assert from "node:assert/strict";
import { validateCooEvidenceExportBrowserStructure } from "../src/coo-evidence-export-browser-validation.js";

const event={source:"agent_event",id:"evt-1",decisionId:"decision-1",actorId:"agent-1",actorType:"agent",agentId:"agent-1",action:null,entityType:null,entityId:null,createdAt:"2026-11-30T06:00:00.000Z",matchStatus:"matched"};
const audit={source:"workspace_audit",id:"audit-1",decisionId:"decision-1",actorId:"reviewer-1",actorType:null,agentId:null,action:"coo.orchestration.dg_decision",entityType:"coo_run",entityId:"run-1",createdAt:"2026-11-30T06:00:00.000Z",matchStatus:"matched"};
const payload=(overrides={})=>({schemaVersion:1,runId:"run-1",exportedAt:"2026-11-30T06:00:00.000Z",inventoryStatus:"consistent",coverageTruncated:false,orphanEvidenceTruncated:false,exportTruncated:false,decisionCount:1,decidedCount:1,totalEventEvidence:1,totalAuditEvidence:1,decisions:[{decisionId:"decision-1",label:"Decision one",decisionStatus:"approved",decision:"approve",required:true,decidedBy:"reviewer-1",decidedAt:"2026-11-30T06:00:00.000Z",evidenceStatus:"complete",evidence:[event,audit],evidenceTruncated:false}],orphanEvents:[],orphanAuditRows:[],...overrides});
const manifest=(p)=>({manifestVersion:1,scope:"workspace-scoped-run-inventory",runId:p.runId,format:"csv",filename:"report.csv",exportedAt:p.exportedAt,sha256:"a".repeat(64),byteLength:100,inventoryStatus:p.inventoryStatus,coverageTruncated:p.coverageTruncated,orphanEvidenceTruncated:p.orphanEvidenceTruncated,exportTruncated:p.exportTruncated,decisionCount:p.decisionCount,decidedCount:p.decidedCount,totalEventEvidence:p.totalEventEvidence,totalAuditEvidence:p.totalAuditEvidence});
const headers=["schemaVersion","runId","exportedAt","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionId","decisionLabel","decisionStatus","decision","required","decidedBy","decidedAt","evidenceSource","evidenceId","evidenceActorId","evidenceActorType","evidenceAgentId","evidenceAction","evidenceEntityType","evidenceEntityId","evidenceCreatedAt","evidenceMatchStatus","evidenceTruncated"];
const row=(r,flags={})=>["1","run-1","2026-11-30T06:00:00.000Z","consistent",String(flags.coverageTruncated??false),String(flags.orphanEvidenceTruncated??false),String(flags.exportTruncated??false),"decision-1","Decision one","approved","approve","true","reviewer-1","2026-11-30T06:00:00.000Z",r.source,r.id,r.actorId,r.actorType,r.agentId,r.action,r.entityType,r.entityId,r.createdAt,r.matchStatus,"false"];
const csv=(rows)=>headers.join(",")+"\r\n"+rows.map(r=>r.map(v=>/[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v).join(",")).join("\r\n")+"\r\n";
const verify=(p,rows)=>validateCooEvidenceExportBrowserStructure("report.csv",manifest(p),csv(rows));

test("E13.83 truncated CSV accepts bounded rows below evidence counters",()=>{
 const p=payload({exportTruncated:true,totalEventEvidence:2,totalAuditEvidence:2});
 const rows=[row(event,{exportTruncated:true}),row(audit,{exportTruncated:true})];
 const result=verify(p,rows);
 assert.equal(result.valid,true,result.errors.join("; "));
 assert.equal(result.completeness,"limited");
});

test("E13.83 truncated CSV rejects event or audit row counts exceeding manifest totals",()=>{
 const p=payload({exportTruncated:true,totalEventEvidence:1,totalAuditEvidence:1});
 const rows=[row(event,{exportTruncated:true}),row({...event,id:"evt-2"},{exportTruncated:true}),row(audit,{exportTruncated:true})];
 const result=verify(p,rows);
 assert.ok(result.errors.includes("csv:evidence-count-overflow"),result.errors.join("; "));
});

test("E13.83 non-truncated CSV requires exact evidence counters",()=>{
 const p=payload({totalEventEvidence:2,totalAuditEvidence:1});
 const result=verify(p,[row(event),row(audit)]);
 assert.ok(result.errors.includes("csv:evidence-count-mismatch"),result.errors.join("; "));
});

test("E13.83 CSV truncation flags must agree across every row",()=>{
 for(const key of ["coverageTruncated","orphanEvidenceTruncated","exportTruncated"]){
  const p=payload({exportTruncated:true});
  const rows=[row(event,{exportTruncated:true}),row(audit,{exportTruncated:true})];
  rows[1][key==="coverageTruncated"?4:key==="orphanEvidenceTruncated"?5:6]=key==="exportTruncated"?"false":"true";
  const result=verify(p,rows);
  assert.ok(result.errors.some(e=>e.includes("row-3:metadata-mismatch")),key+":"+result.errors.join("; "));
 }
});

test("E13.83 CSV truncation flags must agree with manifest",()=>{
 const p=payload({exportTruncated:true,totalEventEvidence:2,totalAuditEvidence:2});
 const rows=[row(event),row(audit)];
 const result=verify(p,rows);
 assert.ok(result.errors.includes("payload:manifest-truncation"),result.errors.join("; "));
});
