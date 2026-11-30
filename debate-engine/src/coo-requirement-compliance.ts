export type CooRequirementInput = {
  objective?: string | null;
  acceptanceCriteria?: unknown;
  taskCriteria?: Array<{ taskId?: string; taskTitle?: string; acceptanceCriteria?: unknown }>;
  deliverables?: string[];
  taskResults?: Array<{ taskId?: string; title?: string; summary?: string; deliverable?: string }>;
  analysis?: string | null;
  summary?: string | null;
};
export type CooComplianceRequirement = {
  id: string;
  text: string;
  source: "acceptance_criterion" | "task_acceptance_criterion" | "mission_objective";
  taskId?: string;
  mandatory: boolean;
};
export type CooComplianceEvidence = {
  source: string;
  sourceId: string;
  text: string;
  strength: "strong" | "supporting";
  score: number;
  matchedTokens: string[];
};
const STOP = new Set(["a","au","aux","avec","ce","ces","dans","de","des","du","en","et","la","le","les","leur","leurs","ou","par","pour","que","qui","sur","un","une","the","and","or","to","of","in","on","for","with","from","by","is","are","be","this","that","as","at","it","its","into","not","plus","moins","tous","toutes","chaque","doit","devra","doivent","sont","sera","etre","être","afin","comme","entre","contre","sans","apres","avant","lors","lorsque","si","sous","vers","au","aux","chez","tout","toute","tres","très","d","l","m","n","s","t","y"]);
function normalize(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu,"").replace(/[^a-z0-9]+/g," ").trim();
}
function tokens(value: string): string[] {
  return normalize(value).split(/\s+/).filter(token => token.length > 2 && !STOP.has(token));
}
function criterionText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const item = value as Record<string, unknown>;
    for (const key of ["text","criterion","requirement","description","title"]) if (typeof item[key] === "string") return (item[key] as string).trim();
  }
  return "";
}
function criterionMandatory(value: unknown): boolean {
  return !(value && typeof value === "object" && !Array.isArray(value) && (value as Record<string,unknown>).mandatory === false);
}
function criteriaArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.trim()) return value.split(/[\n;]+/).map(item => item.trim()).filter(Boolean);
  return [];
}
export function extractCooRequirements(input: Pick<CooRequirementInput,"objective"|"acceptanceCriteria"|"taskCriteria">): CooComplianceRequirement[] {
  const requirements: CooComplianceRequirement[] = [];
  const seen = new Set<string>();
  const add = (text: string, source: CooComplianceRequirement["source"], taskId?: string, mandatory = true) => {
    const value = text.trim();
    const key = normalize(value) + (taskId ? "|task:"+taskId : "");
    if (value.length < 8 || !key || seen.has(key)) return;
    seen.add(key);
    requirements.push({ id: "req-" + (requirements.length + 1), text: value, source, taskId, mandatory });
  };
  for (const criterion of criteriaArray(input.acceptanceCriteria)) add(criterionText(criterion), "acceptance_criterion", undefined, criterionMandatory(criterion));
  for (const task of input.taskCriteria ?? []) {
    for (const criterion of criteriaArray(task.acceptanceCriteria)) add(criterionText(criterion), "task_acceptance_criterion", task.taskId, criterionMandatory(criterion));
  }
  if (!requirements.length && typeof input.objective === "string" && input.objective.trim().length >= 8) {
    add(input.objective.trim(), "mission_objective");
  }
  return requirements;
}
function evidenceFor(input: CooRequirementInput): Array<{source:string;sourceId:string;text:string;strength:"strong"|"supporting";taskId?:string}> {
  const evidence: Array<{source:string;sourceId:string;text:string;strength:"strong"|"supporting";taskId?:string}> = [];
  (input.deliverables ?? []).forEach((text,index) => { if(text.trim()) evidence.push({source:"mission_deliverable",sourceId:"deliverable:"+String(index+1),text,strength:"strong"}); });
  (input.taskResults ?? []).forEach(task => {
    if(task.deliverable?.trim()) evidence.push({source:"task_deliverable",sourceId:"task:"+String(task.taskId||"unknown")+":deliverable",text:task.deliverable,strength:"strong",taskId:task.taskId});
    if(task.summary?.trim()) evidence.push({source:"task_summary",sourceId:"task:"+String(task.taskId||"unknown")+":summary",text:task.summary,strength:"supporting",taskId:task.taskId});
  });
  if(input.analysis?.trim()) evidence.push({source:"mission_analysis",sourceId:"mission:analysis",text:input.analysis,strength:"supporting"});
  if(input.summary?.trim()) evidence.push({source:"mission_summary",sourceId:"mission:summary",text:input.summary,strength:"supporting"});
  return evidence;
}
function evaluate(requirement:CooComplianceRequirement,evidence:Array<{source:string;sourceId:string;text:string;strength:"strong"|"supporting";taskId?:string}>):{status:"satisfied"|"partial"|"missing";score:number;evidence:CooComplianceEvidence[]} {
  const reqTokens=tokens(requirement.text);
  if(!reqTokens.length)return{status:"missing",score:0,evidence:[]};
  const candidates=evidence.filter(item=>!requirement.taskId||!item.taskId||item.taskId===requirement.taskId).map(item=>{
    const itemTokens=new Set(tokens(item.text));
    const matched=reqTokens.filter(token=>itemTokens.has(token));
    return {source:item.source,sourceId:item.sourceId,text:item.text,strength:item.strength,score:matched.length/reqTokens.length,matchedTokens:matched};
  }).filter(item=>item.score>0).sort((a,b)=>b.score-a.score||(a.strength==="strong"?-1:1));
  const best=candidates[0];
  if(!best)return{status:"missing",score:0,evidence:[]};
  const score=Number(best.score.toFixed(2));
  const strongEnough=best.strength==="strong"&&best.score>=0.75&&reqTokens.length>=2;
  const status=strongEnough?"satisfied":best.score>=0.35?"partial":"missing";
  return {status,score,evidence:candidates.slice(0,3).map(item=>({source:item.source,sourceId:item.sourceId,text:item.text,strength:item.strength,score:Number(item.score.toFixed(2)),matchedTokens:item.matchedTokens}))};
}
export function buildCooRequirementCompliance(input:CooRequirementInput) {
  const requirements=extractCooRequirements(input);
  const evidence=evidenceFor(input);
  const mapped=requirements.map(requirement=>({...requirement,...evaluate(requirement,evidence)}));
  const mandatory=mapped.filter(item=>item.mandatory);
  const missingMandatory=mandatory.filter(item=>item.status==="missing");
  const partialMandatory=mandatory.filter(item=>item.status==="partial");
  const complete=mandatory.length>0&&mandatory.every(item=>item.status==="satisfied");
  return {
    contract:"afe-coo-requirement-compliance-v1",
    status:requirements.length===0?"requirements_missing":complete?"complete":mandatory.some(item=>item.status!=="missing")?"partial":"missing",
    complete,
    requirementCount:requirements.length,
    mandatoryCount:mandatory.length,
    satisfiedCount:mapped.filter(item=>item.status==="satisfied").length,
    partialCount:mapped.filter(item=>item.status==="partial").length,
    missingCount:mapped.filter(item=>item.status==="missing").length,
    missingMandatoryIds:missingMandatory.map(item=>item.id),
    partialMandatoryIds:partialMandatory.map(item=>item.id),
    requirements:mapped,
    evidenceCount:evidence.length,
    note:requirements.length===0?"Aucune exigence structurée ni objectif exploitable n’a été fourni; la conformité ne peut pas être déclarée.":"Chaque exigence est reliée à des éléments concrets, ou explicitement marquée partielle/manquante. L’analyse seule ne valide pas une exigence."
  };
}
