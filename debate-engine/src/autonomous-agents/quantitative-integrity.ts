export type QuantitativeEvidenceStatus = "verified" | "estimate" | "assumption" | "missing";
export type QuantitativeOperation = "sum" | "subtract" | "multiply" | "divide" | "percentage_of" | "margin_percent" | "mortality_yield" | "break_even_price";
export type QuantitativeInput = {
  name: string;
  value: number | null;
  unit: string;
  evidenceStatus: QuantitativeEvidenceStatus;
  sourceRef?: string;
  evidenceNote?: string;
};
export type QuantitativeCheck = {
  id: string;
  title: string;
  operation: QuantitativeOperation;
  inputs: QuantitativeInput[];
  reportedResult: number | null;
  resultUnit: string;
  tolerance?: number | null;
};
export type QuantitativeIssue = { code: string; message: string };
export type QuantitativeCheckAudit = {
  id: string;
  title: string;
  operation: QuantitativeOperation;
  status: "passed" | "incomplete" | "failed";
  calculatedResult: number | null;
  reportedResult: number | null;
  resultUnit: string;
  delta: number | null;
  tolerance: number | null;
  inputs: Array<{ name: string; value: number | null; unit: string; evidenceStatus: QuantitativeEvidenceStatus; sourceRef?: string; evidenceNote?: string }>;
  issues: QuantitativeIssue[];
};
export type QuantitativeIntegrityAudit = {
  required: boolean;
  status: "not_applicable" | "passed" | "incomplete" | "failed";
  calculationCount: number;
  passedCount: number;
  incompleteCount: number;
  failedCount: number;
  checks: QuantitativeCheckAudit[];
  issues: QuantitativeIssue[];
};

const QUANTITATIVE_INTENT = /(?:budget|financ|co[uû]t|prix|marge|rentabil|roi|cash.?flow|tr[eé]sorerie|chiffre d.?affaires|revenu|investissement|projection|pr[eé]vision|sensibilit|calcul|quantitativ|volume|rendement|mortalit[eé]|production|faisabilit|breakeven|seuil de rentabilit|unit.?cost|unit cost)/iu;
const NUMERIC_OUTPUT = /(?:\b(?:fcfa|xof|eur|usd|€|\$)\b|\b\d[\d\s,.]*(?:%|\b(?:kg|g|tonnes?|litres?|l|m2|m²|jours?|mois|ann[eé]es?|sujets?|t[eê]tes?|unit[eé]s?|pintades?|poulets?)\b))/iu;
const VALID_OPERATIONS = new Set<QuantitativeOperation>(["sum","subtract","multiply","divide","percentage_of","margin_percent","mortality_yield","break_even_price"]);

function canonicalUnit(unit: string): string {
  const value=unit.trim().toLocaleLowerCase().replace(/\s+/g," ");
  if (/^(fcfa|franc(?:s)? cfa|xof)$/u.test(value)) return "xof";
  if (/^(%|pour cent|pourcentage)$/u.test(value)) return "%";
  if (/^(ratio|fraction)$/u.test(value)) return "ratio";
  if (/^(pintade|pintades|poulet|poulets|sujet|sujets|t[eê]te|t[eê]tes|unit[eé]|unit[eé]s|bird|birds|head|heads)$/u.test(value)) return "unit";
  if (/^(kg|kilogram(?:me)?s?)$/u.test(value)) return "kg";
  if (/^(g|gram(?:me)?s?)$/u.test(value)) return "g";
  if (/^(m2|m²|metres? carr[eé]s?)$/u.test(value)) return "m2";
  return value;
}
function canonicalCompoundUnit(unit: string): string {
  const value=unit.trim().toLocaleLowerCase();
  if (value.includes("/")) return value.split("/").map(canonicalUnit).join("/");
  if (/\bpar\b/iu.test(value)) return value.split(/\bpar\b/iu).map(canonicalUnit).join("/");
  return value.split(/[·×*]/u).map(canonicalUnit).sort().join("*");
}
function safeReference(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  let ref=value.trim().slice(0,500);
  try {
    const url=new URL(ref);
    if (url.protocol==="http:" || url.protocol==="https:") {
      url.search=""; url.hash=""; url.username=""; url.password="";
      ref=url.toString();
    }
  } catch {
    ref=ref.replace(/(?:api[_-]?key|token|secret|password)\s*[:=]\s*[^\s]+/giu,"credential=[REDACTED]")
      .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{20,})\b/gu,"[REDACTED]");
  }
  return ref.slice(0,300);
}
function rounded(value: number): number { return Math.round(value*1e8)/1e8; }
function calculate(check: QuantitativeCheck): { value: number; issues: QuantitativeIssue[] } {
  const values=check.inputs.map(x=>x.value as number);
  const units=check.inputs.map(x=>canonicalUnit(x.unit));
  const resultUnit=canonicalUnit(check.resultUnit);
  const issues: QuantitativeIssue[]=[];
  const addIssue=(code:string,message:string)=>issues.push({code,message});
  const sameUnits=units.every(unit=>unit===units[0]);
  switch(check.operation){
    case "sum":
      if(values.length<2)addIssue("OPERATION_ARITY","Une addition exige au moins deux valeurs.");
      if(!sameUnits)addIssue("UNIT_MISMATCH","Les valeurs additionnées doivent utiliser la même unité.");
      if(resultUnit!==units[0])addIssue("RESULT_UNIT_MISMATCH","L’unité du résultat doit correspondre aux unités additionnées.");
      return {value:values.reduce((a,b)=>a+b,0),issues};
    case "subtract":
      if(values.length!==2)addIssue("OPERATION_ARITY","Une soustraction exige exactement deux valeurs.");
      if(!sameUnits)addIssue("UNIT_MISMATCH","Les valeurs soustraites doivent utiliser la même unité.");
      if(resultUnit!==units[0])addIssue("RESULT_UNIT_MISMATCH","L’unité du résultat doit correspondre à celle des valeurs soustraites.");
      return {value:values[0]-values[1],issues};
    case "multiply":
      if(values.length<2)addIssue("OPERATION_ARITY","Une multiplication exige au moins deux valeurs.");
      const expectedProduct=units.slice().sort().join("*");
      if(canonicalCompoundUnit(check.resultUnit)!==expectedProduct)addIssue("RESULT_UNIT_MISMATCH","L’unité du produit doit correspondre aux unités des facteurs.");
      return {value:values.reduce((a,b)=>a*b,1),issues};
    case "divide":
      if(values.length!==2)addIssue("OPERATION_ARITY","Une division exige exactement deux valeurs.");
      if(values[1]===0)addIssue("DIVISION_BY_ZERO","Le dénominateur ne peut pas être nul.");
      const expectedQuotient=units[0]+"/"+units[1];
      if(canonicalCompoundUnit(check.resultUnit)!==expectedQuotient&&!(units[0]===units[1]&&resultUnit==="ratio"))addIssue("RESULT_UNIT_MISMATCH","L’unité du quotient doit correspondre à l’unité du numérateur par celle du dénominateur.");
      return {value:values[0]/values[1],issues};
    case "percentage_of":
      if(values.length!==2)addIssue("OPERATION_ARITY","Un pourcentage exige une base et un taux.");
      if(units[1]!=="%")addIssue("RATE_UNIT_INVALID","Le second input doit être exprimé en pourcentage.");
      if(values[1]<0||values[1]>100)addIssue("RATE_RANGE_INVALID","Le pourcentage doit être compris entre 0 et 100.");
      if(resultUnit!==units[0])addIssue("RESULT_UNIT_MISMATCH","Le résultat conserve l’unité de la base.");
      return {value:values[0]*values[1]/100,issues};
    case "margin_percent":
      if(values.length!==2)addIssue("OPERATION_ARITY","La marge exige le chiffre d’affaires et le coût.");
      if(!sameUnits)addIssue("UNIT_MISMATCH","Le chiffre d’affaires et le coût doivent être exprimés dans la même unité.");
      if(values[0]<=0)addIssue("DIVISION_BY_ZERO","Le chiffre d’affaires doit être supérieur à zéro.");
      if(resultUnit!=="%")addIssue("RESULT_UNIT_MISMATCH","La marge doit être exprimée en pourcentage.");
      return {value:(values[0]-values[1])/values[0]*100,issues};
    case "mortality_yield":{
      if(values.length!==2)addIssue("OPERATION_ARITY","Le rendement après mortalité exige le nombre initial et le taux.");
      if(!["%","ratio"].includes(units[1]))addIssue("RATE_UNIT_INVALID","Le taux de mortalité doit être en % ou en ratio.");
      const rate=units[1]==="%"?values[1]/100:values[1];
      if(rate<0||rate>1)addIssue("RATE_RANGE_INVALID","Le taux de mortalité doit représenter 0 à 100 %.");
      if(resultUnit!==units[0])addIssue("RESULT_UNIT_MISMATCH","Le nombre produit conserve l’unité de l’effectif initial.");
      return {value:values[0]*(1-rate),issues};
    }
    case "break_even_price":
      if(values.length!==2)addIssue("OPERATION_ARITY","Le prix de revient unitaire exige le coût total et le nombre produit.");
      if(values[1]<=0)addIssue("DIVISION_BY_ZERO","Le nombre produit doit être supérieur à zéro.");
      if(!/(?:\/|\bpar\b)/iu.test(check.resultUnit))addIssue("RESULT_UNIT_MISMATCH","Le résultat doit préciser un coût par unité produite (ex. FCFA/pintade).");
      if(canonicalCompoundUnit(check.resultUnit)!==units[0]+"/"+units[1])addIssue("RESULT_UNIT_MISMATCH","Le prix de revient doit utiliser l’unité du coût total par unité produite.");
      return {value:values[0]/values[1],issues};
  }
  return {value:NaN,issues:[{code:"OPERATION_UNSUPPORTED",message:"Opération de calcul non supportée."}]};
}
export function auditQuantitativeIntegrity(input:{
  objective?: string;
  acceptanceCriteria?: readonly string[];
  summary?: string;
  analysis?: string;
  deliverables?: readonly string[];
  taskResults?: readonly {summary?:string;deliverable?:string}[];
  calculations?: readonly QuantitativeCheck[];
}): QuantitativeIntegrityAudit {
  const calculations: readonly QuantitativeCheck[] = Array.isArray(input.calculations) ? input.calculations as readonly QuantitativeCheck[] : [];
  const evidenceText=[input.objective??"",...(input.acceptanceCriteria??[]),input.summary??"",input.analysis??"",...(input.deliverables??[]),...(input.taskResults??[]).flatMap(x=>[x.summary??"",x.deliverable??""])].join(" ");
  const required=QUANTITATIVE_INTENT.test(evidenceText)||NUMERIC_OUTPUT.test(evidenceText)||calculations.length>0;
  if(!required&&!calculations.length)return {required:false,status:"not_applicable",calculationCount:0,passedCount:0,incompleteCount:0,failedCount:0,checks:[],issues:[]};
  const issues:QuantitativeIssue[]=[];
  const seen=new Set<string>();
  const checks: QuantitativeCheckAudit[] = calculations.map((check: QuantitativeCheck,index: number)=>{
    const id=typeof check?.id==="string"&&check.id.trim()?check.id.trim():"calc-"+(index+1);
    const title=typeof check?.title==="string"&&check.title.trim()?check.title.trim():id;
    const calcIssues:QuantitativeIssue[]=[];
    const add=(code:string,message:string)=>calcIssues.push({code,message});
    if(seen.has(id))add("CALCULATION_ID_DUPLICATE","Identifiant de calcul dupliqué : "+id);
    seen.add(id);
    if(!VALID_OPERATIONS.has(check?.operation))add("OPERATION_UNSUPPORTED","Opération inconnue ou non supportée.");
    if(!Array.isArray(check?.inputs)||check.inputs.length===0)add("INPUTS_MISSING","Le calcul doit fournir ses inputs.");
    const normalizedInputs: QuantitativeInput[]=(Array.isArray(check?.inputs)?check.inputs:[]).map((raw: QuantitativeInput)=>{
      const name=typeof raw?.name==="string"?raw.name.trim():"";
      const unit=typeof raw?.unit==="string"?raw.unit.trim():"";
      const status=raw?.evidenceStatus;
      const value=raw?.value;
      const sourceRef=safeReference(raw?.sourceRef);
      const evidenceNote=typeof raw?.evidenceNote==="string"?raw.evidenceNote.trim().slice(0,300):undefined;
      if(!name)add("INPUT_NAME_MISSING","Un input doit avoir un nom.");
      if(!unit)add("INPUT_UNIT_MISSING","L’unité de chaque input est obligatoire.");
      if(value===null||value===undefined)add("INPUT_VALUE_MISSING","Valeur manquante pour "+(name||"un input")+"; elle ne doit pas être remplacée par zéro.");
      else if(typeof value!=="number"||!Number.isFinite(value))add("INPUT_VALUE_INVALID","Valeur non finie ou invalide pour "+(name||"un input")+".");
      if(!["verified","estimate","assumption","missing"].includes(status))add("EVIDENCE_STATUS_INVALID","Statut de preuve invalide pour "+(name||"un input")+".");
      if(status==="verified"&&!sourceRef)add("VERIFIED_SOURCE_MISSING","Une donnée vérifiée doit référencer sa source : "+(name||"input")+".");
      if(["estimate","assumption"].includes(status)&&!evidenceNote)add("EVIDENCE_NOTE_MISSING","Une estimation ou hypothèse doit être expliquée : "+(name||"input")+".");
      if(status==="missing")add("EVIDENCE_MISSING","La preuve de la donnée est absente : "+(name||"input")+".");
      return {name,value:typeof value==="number"&&Number.isFinite(value)?value:null,unit,evidenceStatus:status as QuantitativeEvidenceStatus,sourceRef,evidenceNote};
    });
    const reported=check?.reportedResult;
    if(reported===null||reported===undefined)add("REPORTED_RESULT_MISSING","Le résultat déclaré est absent.");
    else if(typeof reported!=="number"||!Number.isFinite(reported))add("REPORTED_RESULT_INVALID","Le résultat déclaré doit être un nombre fini.");
    if(!check?.resultUnit?.trim())add("RESULT_UNIT_MISSING","L’unité du résultat est obligatoire.");
    const tolerance=check?.tolerance;
    if(tolerance!==null&&tolerance!==undefined&&(typeof tolerance!=="number"||!Number.isFinite(tolerance)||tolerance<0))add("TOLERANCE_INVALID","La tolérance doit être un nombre positif ou nul.");
    const usable=normalizedInputs.every(x=>x.value!==null)&&typeof reported==="number"&&Number.isFinite(reported)&&Boolean(check?.resultUnit?.trim())&&VALID_OPERATIONS.has(check.operation);
    let calculatedResult:number|null=null,delta:number|null=null,actualTolerance:number|null=null;
    if(usable){
      const calculation=calculate({...check,inputs:normalizedInputs as QuantitativeInput[]});
      calcIssues.push(...calculation.issues);
      if(Number.isFinite(calculation.value))calculatedResult=rounded(calculation.value);
      else add("CALCULATED_RESULT_INVALID","Le résultat calculé n’est pas fini.");
      if(calculatedResult!==null){
        delta=rounded(Math.abs(calculatedResult-reported));
        actualTolerance=typeof tolerance==="number"&&Number.isFinite(tolerance)&&tolerance>=0?tolerance:Math.max(0.01,Math.abs(calculatedResult)*0.005);
        if(delta>actualTolerance)add("RESULT_MISMATCH","Le résultat déclaré diffère du calcul déterministe de "+delta+" "+check.resultUnit+" (tolérance "+actualTolerance+").");
      }
    }
    const failedCodes=new Set(["CALCULATION_ID_DUPLICATE","OPERATION_UNSUPPORTED","OPERATION_ARITY","UNIT_MISMATCH","RESULT_UNIT_MISMATCH","DIVISION_BY_ZERO","RATE_UNIT_INVALID","RATE_RANGE_INVALID","CALCULATED_RESULT_INVALID","RESULT_MISMATCH","VERIFIED_SOURCE_MISSING","EVIDENCE_STATUS_INVALID","TOLERANCE_INVALID"]);
    const status: QuantitativeCheckAudit["status"]=calcIssues.some(x=>failedCodes.has(x.code))?"failed":calcIssues.length?"incomplete":"passed";
    return {id,title,operation:check?.operation,status,calculatedResult,reportedResult:typeof reported==="number"&&Number.isFinite(reported)?reported:null,resultUnit:typeof check?.resultUnit==="string"?check.resultUnit:"",delta,tolerance:actualTolerance,inputs:normalizedInputs,issues:calcIssues};
  });
  if(required&&!checks.length)issues.push({code:"QUANTITATIVE_CHECKS_MISSING",message:"Mission quantitative : aucun registre de calcul déterministe n’a été fourni."});
  for(const check of checks)issues.push(...check.issues.map((x:QuantitativeIssue)=>({code:check.id+"."+x.code,message:check.title+": "+x.message})));
  const passedCount=checks.filter(x=>x.status==="passed").length;
  const incompleteCount=checks.filter(x=>x.status==="incomplete").length;
  const failedCount=checks.filter(x=>x.status==="failed").length;
  const status=failedCount?"failed":incompleteCount||required&&!checks.length?"incomplete":checks.length?"passed":"not_applicable";
  return {required,status,calculationCount:checks.length,passedCount,incompleteCount,failedCount,checks,issues};
}
