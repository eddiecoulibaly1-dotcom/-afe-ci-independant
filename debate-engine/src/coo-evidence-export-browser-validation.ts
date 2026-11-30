export type LocalCooEvidenceStructureResult = { valid:boolean; errors:string[]; summary:string; completeness:"complete"|"limited"|"inconsistent"|"unverified" };
export function validateCooEvidenceExportBrowserStructure(filename: string, manifestValue: unknown, content: string): LocalCooEvidenceStructureResult {
  const errors:string[]=[];
  const rec=(v:unknown):Record<string,any>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,any>:{};
  const nonEmpty=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0;
  const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
  const date=(v:unknown):boolean=>typeof v==="string"&&Number.isFinite(Date.parse(v));
  const strictUtcTimestamp=(v:unknown):boolean=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
  const bool=(v:unknown):boolean=>typeof v==="boolean";
  const status=(v:unknown):boolean=>["consistent","inconsistent","unverified"].includes(String(v));
  const match=(v:unknown):boolean=>["matched","mismatch","duplicate","orphan","unverified"].includes(String(v));
  const exact=(v:Record<string,any>,keys:string[],label:string)=>{for(const k of keys)if(!(k in v))errors.push(label+":missing:"+k);for(const k of Object.keys(v))if(!keys.includes(k))errors.push(label+":unexpected:"+k)};
  const MANIFEST_KEYS=["manifestVersion","scope","runId","format","filename","exportedAt","sha256","byteLength","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence"];
  const TOP_KEYS=["schemaVersion","runId","exportedAt","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence","decisions","orphanEvents","orphanAuditRows"];
  const DECISION_KEYS=["decisionId","label","decisionStatus","decision","required","decidedBy","decidedAt","evidenceStatus","evidence","evidenceTruncated"];
  const REF_KEYS=["source","id","decisionId","actorId","actorType","agentId","action","entityType","entityId","createdAt","matchStatus"];
  const EVIDENCE_STATUSES=["pending","complete","missing_event","missing_audit","missing_both","duplicate_event","duplicate_audit","duplicate_both","mismatch","unverified"];
  const CSV_HEADERS=["schemaVersion","runId","exportedAt","inventoryStatus","coverageTruncated","orphanEvidenceTruncated","exportTruncated","decisionId","decisionLabel","decisionStatus","decision","required","decidedBy","decidedAt","evidenceSource","evidenceId","evidenceActorId","evidenceActorType","evidenceAgentId","evidenceAction","evidenceEntityType","evidenceEntityId","evidenceCreatedAt","evidenceMatchStatus","evidenceTruncated"];
  const m=rec(manifestValue),format=m.format,runId=m.runId,inventoryStatus=m.inventoryStatus;
  exact(m,MANIFEST_KEYS,"manifest");
  if(m.manifestVersion!==1)errors.push("manifest:version");
  if(m.scope!=="workspace-scoped-run-inventory")errors.push("manifest:scope");
  if(!nonEmpty(runId))errors.push("manifest:runId");
  if(format!=="json"&&format!=="csv")errors.push("manifest:format");
  if(m.filename!==filename)errors.push("manifest:filename");
  if(format==="json"&&!filename.endsWith(".json"))errors.push("manifest:json-extension");
  if(format==="csv"&&!filename.endsWith(".csv"))errors.push("manifest:csv-extension");
  if(!strictUtcTimestamp(m.exportedAt))errors.push("manifest:exportedAt");
  if(typeof m.sha256!=="string"||!/^[a-f0-9]{64}$/i.test(m.sha256))errors.push("manifest:sha256");
  if(!count(m.byteLength)||m.byteLength===0)errors.push("manifest:byteLength");
  if(!status(inventoryStatus))errors.push("manifest:inventoryStatus");
  for(const k of ["coverageTruncated","orphanEvidenceTruncated","exportTruncated"])if(!bool(m[k]))errors.push("manifest:"+k);
  for(const k of ["decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence"])if(!count(m[k]))errors.push("manifest:"+k);
  if(count(m.decidedCount)&&count(m.decisionCount)&&m.decidedCount>m.decisionCount)errors.push("manifest:decidedCount-overflow");
  let payloadRunId="",payloadExportedAt="",payloadStatus="",coverageTruncated=false,orphanEvidenceTruncated=false,exportTruncated=false,decisionCount=0,decidedCount=0,eventCount=0,auditCount=0,orphanCount=0;
  const decisionMap=new Map<string,{signature:string;status:string;events:number;audits:number;eventMatched:boolean;auditMatched:boolean}>();
  const seenEvidenceIds=new Set<string>();
  if(format==="json"){
    let p:Record<string,any>={};try{p=rec(JSON.parse(content))}catch{errors.push("payload:invalid-json")}
    exact(p,TOP_KEYS,"payload");
    if(p.schemaVersion!==1)errors.push("payload:schemaVersion");
    if(!nonEmpty(p.runId))errors.push("payload:runId");else payloadRunId=p.runId;
    if(!strictUtcTimestamp(p.exportedAt))errors.push("payload:exportedAt");else payloadExportedAt=p.exportedAt;
    if(!status(p.inventoryStatus))errors.push("payload:inventoryStatus");else payloadStatus=p.inventoryStatus;
    for(const k of ["coverageTruncated","orphanEvidenceTruncated","exportTruncated"])if(!bool(p[k]))errors.push("payload:"+k);
    coverageTruncated=p.coverageTruncated===true;orphanEvidenceTruncated=p.orphanEvidenceTruncated===true;exportTruncated=p.exportTruncated===true;
    for(const k of ["decisionCount","decidedCount","totalEventEvidence","totalAuditEvidence"])if(!count(p[k]))errors.push("payload:"+k);
    if(!Array.isArray(p.decisions))errors.push("payload:decisions");if(!Array.isArray(p.orphanEvents))errors.push("payload:orphanEvents");if(!Array.isArray(p.orphanAuditRows))errors.push("payload:orphanAuditRows");
    const decisions=Array.isArray(p.decisions)?p.decisions:[],events=Array.isArray(p.orphanEvents)?p.orphanEvents:[],audits=Array.isArray(p.orphanAuditRows)?p.orphanAuditRows:[];
    decisionCount=decisions.length;const ids=new Set<string>();
    const validateRef=(value:unknown,label:string,expectedSource?:string,expectedMatch?:string,parentId?:string)=>{
      const r=rec(value);exact(r,REF_KEYS,label);
      if(r.source!=="agent_event"&&r.source!=="workspace_audit")errors.push(label+":source");
      if(expectedSource&&r.source!==expectedSource)errors.push(label+":source-mismatch");
      if(!nonEmpty(r.id))errors.push(label+":id");
      if(nonEmpty(r.id)&&(r.source==="agent_event"||r.source==="workspace_audit")){const key=r.source+":"+r.id;if(seenEvidenceIds.has(key))errors.push(label+":duplicate-evidence-id");else seenEvidenceIds.add(key);}
      if(r.decisionId!==null&&!nonEmpty(r.decisionId))errors.push(label+":decisionId");
      for(const k of ["actorId","actorType","agentId","action","entityType","entityId"])if(r[k]!==null&&typeof r[k]!=="string")errors.push(label+":"+k);
      if(!strictUtcTimestamp(r.createdAt))errors.push(label+":createdAt");
      if(!match(r.matchStatus))errors.push(label+":matchStatus");
      if(expectedMatch&&r.matchStatus!==expectedMatch)errors.push(label+":matchStatus-mismatch");
      if(parentId&&r.decisionId!==parentId)errors.push(label+":parent-decisionId");
      if(r.source==="agent_event"&&(r.action!==null||r.entityType!==null||r.entityId!==null))errors.push(label+":agent-event-fields");
      if(r.source==="workspace_audit"&&(r.actorType!==null||r.agentId!==null))errors.push(label+":audit-fields");
      if(r.source==="agent_event")eventCount++;else if(r.source==="workspace_audit")auditCount++;
      return r;
    };
    for(const [i,v] of decisions.entries()){
      const d=rec(v),label="decision["+i+"]";exact(d,DECISION_KEYS,label);
      if(!nonEmpty(d.decisionId))errors.push(label+":decisionId");else if(ids.has(d.decisionId))errors.push(label+":duplicate-decisionId");else ids.add(d.decisionId);
      if(!nonEmpty(d.label))errors.push(label+":label");
      if(!["pending","approved","rejected"].includes(d.decisionStatus))errors.push(label+":decisionStatus");
      if(!bool(d.required))errors.push(label+":required");
      if(d.decisionStatus==="pending"){if(d.decision!==null)errors.push(label+":pending-decision");if(d.decidedBy!==null)errors.push(label+":pending-decidedBy");if(d.decidedAt!==null)errors.push(label+":pending-decidedAt");}
      else if(d.decisionStatus==="approved"||d.decisionStatus==="rejected"){if(d.decision!==(d.decisionStatus==="approved"?"approve":"reject"))errors.push(label+":decision-status");if(!nonEmpty(d.decidedBy))errors.push(label+":decidedBy");if(!strictUtcTimestamp(d.decidedAt))errors.push(label+":decidedAt");decidedCount++;}
      else if(d.decision!==null&&typeof d.decision!=="string")errors.push(label+":decision");
      if(!EVIDENCE_STATUSES.includes(d.evidenceStatus))errors.push(label+":evidenceStatus");
      if(!Array.isArray(d.evidence))errors.push(label+":evidence");
      if(!bool(d.evidenceTruncated))errors.push(label+":evidenceTruncated");
      if(d.evidenceTruncated===true&&!exportTruncated)errors.push(label+":truncation-flag");
      const refs=Array.isArray(d.evidence)?d.evidence:[];
      if(d.decisionStatus==="pending"){if(d.evidenceStatus!=="pending"||refs.length||d.evidenceTruncated===true)errors.push(label+":pending-evidence-contract");}
      if(d.decisionStatus==="approved"||d.decisionStatus==="rejected"){
        if(d.evidenceStatus==="pending")errors.push(label+":decided-pending-evidence");
        const ev=refs.filter(r=>rec(r).source==="agent_event"),au=refs.filter(r=>rec(r).source==="workspace_audit");
        if(d.evidenceStatus==="complete"&&(ev.length!==1||au.length!==1||refs.some(r=>rec(r).matchStatus!=="matched")))errors.push(label+":complete-contract");
        if(d.evidenceStatus==="missing_event"&&(ev.length!==0||au.length!==1))errors.push(label+":missing-event-contract");
        if(d.evidenceStatus==="missing_audit"&&(ev.length!==1||au.length!==0))errors.push(label+":missing-audit-contract");
        if(d.evidenceStatus==="missing_both"&&refs.length)errors.push(label+":missing-both-contract");
        if(d.evidenceStatus==="duplicate_event"&&ev.length<2)errors.push(label+":duplicate-event-contract");
        if(d.evidenceStatus==="duplicate_audit"&&au.length<2)errors.push(label+":duplicate-audit-contract");
        if(d.evidenceStatus==="duplicate_both"&&(ev.length<2||au.length<2))errors.push(label+":duplicate-both-contract");
        if(d.evidenceStatus==="mismatch"&&!refs.some(r=>rec(r).matchStatus==="mismatch"))errors.push(label+":mismatch-contract");
      }
      refs.forEach((r,j)=>validateRef(r,label+".evidence["+j+"]",undefined,undefined,d.decisionId));
    }
    events.forEach((r,i)=>validateRef(r,"orphanEvents["+i+"]","agent_event","orphan"));
    audits.forEach((r,i)=>validateRef(r,"orphanAuditRows["+i+"]","workspace_audit","orphan"));
    orphanCount=events.length+audits.length;
    if(p.decisionCount!==decisionCount)errors.push("payload:decisionCount-mismatch");
    if(p.decidedCount!==decidedCount)errors.push("payload:decidedCount-mismatch");
    if(!exportTruncated&&(p.totalEventEvidence!==eventCount||p.totalAuditEvidence!==auditCount))errors.push("payload:evidence-count-mismatch");
    if(exportTruncated&&(p.totalEventEvidence<eventCount||p.totalAuditEvidence<auditCount))errors.push("payload:evidence-count-underflow");
    if(coverageTruncated&&inventoryStatus==="consistent")errors.push("payload:coverage-status");
    if(inventoryStatus==="consistent"&&(orphanCount||decisions.some(d=>d.decisionStatus!=="pending"&&d.evidenceStatus!=="complete")))errors.push("payload:consistent-status");
  } else if(format==="csv"){
    const parseCsv=(input:string)=>{const rows:string[][]=[];const csvInput=input.charCodeAt(0)===0xfeff?input.slice(1):input;let row:string[]=[],cell="",quoted=false,afterQuote=false,recordTouched=false;const pushCell=()=>{row.push(cell);cell=""};const pushRow=()=>{if(!recordTouched)errors.push("csv:empty-record");pushCell();rows.push(row);row=[];recordTouched=false};for(let i=0;i<csvInput.length;i++){const ch=csvInput[i];if(quoted){if(ch==='"'&&csvInput[i+1]==='"'){cell+='"';i++;}else if(ch==='"'){quoted=false;afterQuote=true;}else cell+=ch;}else if(ch==='"'){recordTouched=true;if(cell||afterQuote)errors.push("csv:quote-position");else quoted=true;}else if(ch===","){recordTouched=true;pushCell();afterQuote=false;}else if(ch==="\n"){pushRow();afterQuote=false;}else if(ch==="\r"){if(csvInput[i+1]==="\n")i++;pushRow();afterQuote=false;}else{recordTouched=true;if(afterQuote)errors.push("csv:after-quote");cell+=ch;}}if(quoted)errors.push("csv:unterminated-quote");if(cell||row.length)pushRow();return rows;};const rows=parseCsv(content);if(!rows.length)errors.push("csv:empty");
    if(rows.length&&(rows[0].length!==CSV_HEADERS.length||rows[0].some((h,i)=>h!==CSV_HEADERS[i])))errors.push("csv:header");
    const data=rows.slice(1);const decisionIds=new Set<string>(),decidedIds=new Set<string>(),pendingRowIds=new Set<string>(),emptyDecisionRowIds=new Set<string>(),metadata=new Map<string,{signature:string;status:string;events:number;audits:number;eventMatched:boolean;auditMatched:boolean}>();let metaSig:string|null=null;
    for(const [i,row] of data.entries()){const label="csv:row-"+(i+2);if(row.length!==CSV_HEADERS.length){errors.push(label+":width");continue;}
      if(row[0]!=="1")errors.push(label+":version");if(!nonEmpty(row[1]))errors.push(label+":runId");if(!strictUtcTimestamp(row[2]))errors.push(label+":exportedAt");if(!status(row[3]))errors.push(label+":inventoryStatus");for(const k of [4,5,6])if(row[k]!=="true"&&row[k]!=="false")errors.push(label+":flag");
      const sig=row.slice(1,7).join("|");if(metaSig===null)metaSig=sig;else if(metaSig!==sig)errors.push(label+":metadata-mismatch");
      if(row.some(c=>/^[\u0000-\u001f\u007f-\u009f\uFEFF]|^\s*[=+\-@]/.test(c)&&!c.startsWith("'")))errors.push(label+":formula-risk");
      const id=row[7],labelText=row[8],decisionStatus=row[9],decision=row[10],required=row[11],decidedBy=row[12],decidedAt=row[13],source=row[14],evidenceId=row[15],matchStatus=row[23],evidenceTruncated=row[24];if(source&&!strictUtcTimestamp(row[22]))errors.push(label+":"+(decisionStatus==="orphan"?"orphan-createdAt":"evidence-createdAt"));
      if((source==="agent_event"||source==="workspace_audit")&&nonEmpty(evidenceId)){const key=source+":"+evidenceId;if(seenEvidenceIds.has(key))errors.push(label+":duplicate-evidence-id");else seenEvidenceIds.add(key);}
      if(decisionStatus==="orphan"){orphanCount++;if(id||labelText||decision||required||decidedBy||decidedAt||evidenceTruncated)errors.push(label+":orphan-fields");if(source!=="agent_event"&&source!=="workspace_audit")errors.push(label+":orphan-source");if(!nonEmpty(evidenceId)||matchStatus!=="orphan")errors.push(label+":orphan-evidence");if(source==="agent_event"&&(row[19]||row[20]||row[21]))errors.push(label+":orphan-agent-event-fields");if(source==="workspace_audit"&&(row[17]||row[18]))errors.push(label+":orphan-audit-fields");}
      else {if(!nonEmpty(id)||!nonEmpty(labelText))errors.push(label+":decision-identity");if(!["pending","approved","rejected"].includes(decisionStatus))errors.push(label+":decisionStatus");if(required!=="true"&&required!=="false")errors.push(label+":required");if(evidenceTruncated!=="true"&&evidenceTruncated!=="false")errors.push(label+":evidenceTruncated");
        if(decisionStatus==="pending"){if(id){if(pendingRowIds.has(id))errors.push(label+":duplicate-pending-decision");else pendingRowIds.add(id);}if(decision||decidedBy||decidedAt||source||evidenceTruncated==="true")errors.push(label+":pending-contract");}
        else if(decisionStatus==="approved"||decisionStatus==="rejected"){if(decision!==(decisionStatus==="approved"?"approve":"reject")||!nonEmpty(decidedBy)||!strictUtcTimestamp(decidedAt))errors.push(label+":decision-state");if(evidenceTruncated==="true"&&row[6]!=="true")errors.push(label+":evidence-truncation-flag-mismatch");decidedIds.add(id);if(!source){if(emptyDecisionRowIds.has(id))errors.push(label+":duplicate-empty-evidence-row");else emptyDecisionRowIds.add(id);}}
        if(id){decisionIds.add(id);const signature=row.slice(8,14).join("|")+"|"+row[24],prior=metadata.get(id);if(prior&&prior.signature!==signature)errors.push(label+":decision-metadata");if(!prior)metadata.set(id,{signature,status:decisionStatus,events:0,audits:0,eventMatched:true,auditMatched:true});}
        if(source){if(source!=="agent_event"&&source!=="workspace_audit")errors.push(label+":source");if(!nonEmpty(evidenceId)||!match(matchStatus)||matchStatus==="orphan")errors.push(label+":evidence");if(source==="agent_event"&&(row[19]||row[20]||row[21]))errors.push(label+":agent-event-fields");if(source==="workspace_audit"&&(row[17]||row[18]))errors.push(label+":audit-fields");if(source==="agent_event"){eventCount++;const d=metadata.get(id);if(d){d.events++;d.eventMatched=d.eventMatched&&matchStatus==="matched";}}if(source==="workspace_audit"){auditCount++;const d=metadata.get(id);if(d){d.audits++;d.auditMatched=d.auditMatched&&matchStatus==="matched";}}}
        else if(row.slice(15,24).some(v=>v!==""))errors.push(label+":empty-source-fields");
      }
      if(source==="agent_event"&&decisionStatus==="orphan")eventCount++;if(source==="workspace_audit"&&decisionStatus==="orphan")auditCount++;
    }
    for(const id of emptyDecisionRowIds){const d=metadata.get(id);if(d&&(d.events||d.audits))errors.push("csv:empty-evidence-row-mixed:"+id);}decisionCount=decisionIds.size;decidedCount=decidedIds.size;payloadRunId=data[0]?.[1]||runId;payloadExportedAt=data[0]?.[2]||m.exportedAt;payloadStatus=data[0]?.[3]||inventoryStatus;coverageTruncated=data[0]?.[4]==="true"||data.length===0&&m.coverageTruncated===true;orphanEvidenceTruncated=data[0]?.[5]==="true"||data.length===0&&m.orphanEvidenceTruncated===true;exportTruncated=data[0]?.[6]==="true"||data.length===0&&m.exportTruncated===true;
    if(payloadStatus==="consistent"&&coverageTruncated)errors.push("csv:coverage-status");if(payloadStatus==="consistent"&&orphanCount)errors.push("csv:consistent-orphans");
    if(payloadStatus==="consistent"&&!exportTruncated)for(const [id,d] of metadata){if(d.status==="pending"){if(d.events||d.audits)errors.push("csv:consistent-pending:"+id);}else if(d.status==="approved"||d.status==="rejected")if(d.events!==1||d.audits!==1||!d.eventMatched||!d.auditMatched)errors.push("csv:consistent-pair:"+id);}
    if(!exportTruncated&&(eventCount!==m.totalEventEvidence||auditCount!==m.totalAuditEvidence))errors.push("csv:evidence-count-mismatch");if(exportTruncated&&(eventCount>m.totalEventEvidence||auditCount>m.totalAuditEvidence))errors.push("csv:evidence-count-overflow");
    if(decisionCount!==m.decisionCount||decidedCount!==m.decidedCount)errors.push("csv:decision-count-mismatch");
  } else errors.push("payload:format");
  if(payloadRunId&&payloadRunId!==runId)errors.push("payload:manifest-runId");if(payloadExportedAt&&payloadExportedAt!==m.exportedAt)errors.push("payload:manifest-exportedAt");if(payloadStatus&&payloadStatus!==inventoryStatus)errors.push("payload:manifest-status");
  if(coverageTruncated!==m.coverageTruncated||orphanEvidenceTruncated!==m.orphanEvidenceTruncated||exportTruncated!==m.exportTruncated)errors.push("payload:manifest-truncation");
  if(decisionCount!==m.decisionCount||decidedCount!==m.decidedCount)errors.push("payload:manifest-counts");
  const completeness=inventoryStatus==="inconsistent"?"inconsistent":inventoryStatus==="unverified"||coverageTruncated||orphanEvidenceTruncated||exportTruncated?"limited":"complete";
  const summary="Structure "+(errors.length?"KO":"OK")+" · Inventaire "+inventoryStatus+" · "+decisionCount+" décision(s), "+decidedCount+" décidée(s), "+eventCount+" événement(s), "+auditCount+" audit(s) · "+(completeness==="complete"?"Complétude non tronquée selon manifeste":completeness==="limited"?"Couverture ou export limité / non vérifié":"Inventaire incohérent")+" · Authenticité non établie (manifeste non signé).";
  return {valid:errors.length===0,errors,summary,completeness};
}
