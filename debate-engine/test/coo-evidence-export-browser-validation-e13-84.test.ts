import test from "node:test";
import assert from "node:assert/strict";
import { validateCooEvidenceExportBrowserStructure } from "../src/coo-evidence-export-browser-validation.js";

const event={source:"agent_event",id:"evt-1",decisionId:"decision-1",actorId:"agent-1",actorType:"agent",agentId:"agent-1",action:null,entityType:null,entityId:null,createdAt:"2026-11-30T06:00:00.000Z",matchStatus:"matched"};
const audit={source:"workspace_audit",id:"audit-1",decisionId:"decision-1",actorId:"reviewer-1",actorType:null,agentId:null,action:"coo.orchestration.dg_decision",entityType:"coo_run",entityId:"run-1",createdAt:"2026-11-30T06:00:00.000Z",matchStatus:"matched"};
const payload=(exportTruncated=false)=>({schemaVersion:1,runId:"run-1",exportedAt:"2026-11-30T06:00:00.000Z",inventoryStatus:"consistent",coverageTruncated:false,orphanEvidenceTruncated:false,exportTruncated,decisionCount:1,decidedCount:1,totalEventEvidence:1,totalAuditEvidence:1,decisions:[{decisionId:"decision-1",label:"Decision one",decisionStatus:"approved",decision:"approve",required:true,decidedBy:"reviewer-1",decidedAt:"2026-11-30T06:00:00.000Z",evidenceStatus:"complete",evidence:[event,audit],evidenceTruncated:exportTruncated}],orphanEvents:[],orphanAuditRows:[]});
const manifest=(p)=>({manifestVersion:1,scope:"workspace-scoped-run-inventory",runId:p.runId,format:"csv",filename:"report.csv",exportedAt:p.exportedAt,sha256:"a".repeat(64),byteLength:100,inventoryStatus:p.inventoryStatus,coverageTruncated:p.coverageTruncated,orphanEvidenceTruncated:p.orphanEvidenceTruncated,exportTruncated:p.exportTruncated,decisionCount:p.decisionCount,decidedCount:p.decidedCount,totalEventEvidence:p.totalEventEvidence,totalAuditEvidence:p.totalAuditEvidence});
const headers=["schemaVersion","runId","exportedAt","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionId","decisionLabel","decisionStatus","decision","required","decidedBy","decidedAt","evidenceSource","evidenceId","evidenceActorId","evidenceActorType","evidenceAgentId","evidenceAction","evidenceEntityType","evidenceEntityId","evidenceCreatedAt","evidenceMatchStatus","evidenceTruncated"];
const row=(r,globalTruncated=false,decisionTruncated=false)=>["1","run-1","2026-11-30T06:00:00.000Z","consistent","false","false",String(globalTruncated),"decision-1","Decision one","approved","approve","true","reviewer-1","2026-11-30T06:00:00.000Z",r.source,r.id,r.actorId,r.actorType,r.agentId,r.action,r.entityType,r.entityId,r.createdAt,r.matchStatus,String(decisionTruncated)];
const csv=(rows)=>headers.join(",")+"\r\n"+rows.map(r=>r.map(v=>/[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v).join(",")).join("\r\n")+"\r\n";
const verify=(p,rows)=>validateCooEvidenceExportBrowserStructure("report.csv",manifest(p),csv(rows));

test("E13.84 CSV rejects per-decision evidence truncation when export flag is false",()=>{
 const p=payload(false),result=verify(p,[row(event,false,true),row(audit,false,true)]);
 assert.ok(result.errors.includes("csv:row-2:evidence-truncation-flag-mismatch"),result.errors.join("; "));
});

test("E13.84 CSV accepts per-decision truncation when export is explicitly truncated",()=>{
 const p=payload(true),result=verify(p,[row(event,true,true),row(audit,true,true)]);
 assert.equal(result.valid,true,result.errors.join("; "));
 assert.equal(result.completeness,"limited");
});

test("E13.84 CSV requires per-decision truncation flags to agree across evidence rows",()=>{
 const p=payload(true),result=verify(p,[row(event,true,true),row(audit,true,false)]);
 assert.ok(result.errors.includes("csv:row-3:decision-metadata"),result.errors.join("; "));
});
