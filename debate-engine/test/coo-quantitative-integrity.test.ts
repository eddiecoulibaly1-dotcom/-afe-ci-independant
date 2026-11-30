import test from "node:test";
import assert from "node:assert/strict";
import { auditQuantitativeIntegrity } from "../src/autonomous-agents/quantitative-integrity.js";

const input=(name:string,value:number|null,unit:string,evidenceStatus:"verified"|"estimate"|"assumption"|"missing"="verified",sourceRef?:string,evidenceNote?:string)=>({name,value,unit,evidenceStatus,sourceRef,evidenceNote});
const check=(operation:any,inputs:any[],reportedResult:number|null,resultUnit:string,id="c1",tolerance?:number|null)=>({id,title:"Calcul de contrôle",operation,inputs,reportedResult,resultUnit,tolerance});
const mission=(calculations:any[],objective="Calculer les coûts, marges et projections d'un projet")=>auditQuantitativeIntegrity({objective,calculations});

test("quantitative mission without checks remains incomplete and never substitutes zero",()=>{
 const audit=mission([]);
 assert.equal(audit.required,true);assert.equal(audit.status,"incomplete");
 assert.ok(audit.issues.some(x=>x.code==="QUANTITATIVE_CHECKS_MISSING"));
});
test("qualitative mission without numerical signals is not applicable",()=>{
 const audit=auditQuantitativeIntegrity({objective:"Évaluer les risques de gouvernance",summary:"Analyse qualitative et recommandations."});
 assert.equal(audit.status,"not_applicable");assert.equal(audit.required,false);
});
test("sum with matching units and verified provenance passes",()=>{
 const audit=mission([check("sum",[input("A",1000,"FCFA","verified","fact:price-a"),input("B",2500,"XOF","verified","fact:price-b")],3500,"FCFA")]);
 assert.equal(audit.status,"passed");assert.equal(audit.checks[0].calculatedResult,3500);
});
test("sum mismatch is blocking",()=>{
 const audit=mission([check("sum",[input("A",1000,"FCFA","verified","source-a"),input("B",2500,"FCFA","verified","source-b")],3400,"FCFA")]);
 assert.equal(audit.status,"failed");assert.ok(audit.issues.some(x=>x.code.endsWith("RESULT_MISMATCH")));
});
test("add/subtract unit mismatch fails closed",()=>{
 const audit=mission([check("sum",[input("weight",2,"kg","verified","source"),input("price",3000,"FCFA","verified","source")],3002,"FCFA")]);
 assert.equal(audit.status,"failed");assert.ok(audit.issues.some(x=>x.code.endsWith("UNIT_MISMATCH")));
});
test("division by zero is flagged without certifying a result",()=>{
 const audit=mission([check("divide",[input("cost",2000,"FCFA","verified","s"),input("birds",0,"pintades","verified","s")],0,"FCFA/pintade")]);
 assert.equal(audit.status,"failed");assert.ok(audit.issues.some(x=>x.code.endsWith("DIVISION_BY_ZERO")));
});

test("multiply and divide validate compound units",()=>{
 const product=mission([check("multiply",[input("quantity",2,"kg","verified","s"),input("price",3,"FCFA","verified","s")],6,"FCFA*kg")]);
 const invalidProduct=mission([check("multiply",[input("quantity",2,"kg","verified","s"),input("price",3,"FCFA","verified","s")],6,"kg")]);
 const quotient=mission([check("divide",[input("cost",10000,"FCFA","verified","s"),input("birds",4,"pintades","verified","s")],2500,"FCFA/pintade")]);
 const invalidQuotient=mission([check("divide",[input("cost",10000,"FCFA","verified","s"),input("birds",4,"pintades","verified","s")],2500,"FCFA")]);
 assert.equal(product.status,"passed");
 assert.equal(invalidProduct.status,"failed");
 assert.equal(quotient.status,"passed");
 assert.equal(invalidQuotient.status,"failed");
});
\ntest("percentage of a base is deterministically computed",()=>{
 const audit=mission([check("percentage_of",[input("base",20000,"FCFA","verified","s"),input("rate",15,"%","verified","s")],3000,"FCFA")]);
 assert.equal(audit.status,"passed");assert.equal(audit.checks[0].calculatedResult,3000);
});
test("margin percentage is checked against revenue and cost",()=>{
 const audit=mission([check("margin_percent",[input("revenue",10000,"FCFA","verified","s"),input("cost",7500,"FCFA","verified","s")],25,"%")]);
 assert.equal(audit.status,"passed");assert.equal(audit.checks[0].calculatedResult,25);
});
test("mortality yield accepts percent or ratio and returns unit count",()=>{
 const audit=mission([check("mortality_yield",[input("initial",350,"pintades","verified","s"),input("mortality",8,"%","verified","s")],322,"pintades")]);
 assert.equal(audit.status,"passed");assert.equal(audit.checks[0].calculatedResult,322);
});
test("break-even unit price requires explicit per-unit output",()=>{
 const audit=mission([check("break_even_price",[input("total cost",500000,"FCFA","verified","s"),input("sold",320,"pintades","verified","s")],1562.5,"FCFA/pintade")]);
 assert.equal(audit.status,"passed");assert.equal(audit.checks[0].calculatedResult,1562.5);
});
test("verified input without source fails provenance",()=>{
 const audit=mission([check("sum",[input("A",2,"FCFA","verified"),input("B",3,"FCFA","verified","s")],5,"FCFA")]);
 assert.equal(audit.status,"failed");assert.ok(audit.issues.some(x=>x.code.endsWith("VERIFIED_SOURCE_MISSING")));
});
test("assumptions and estimates require an explanatory note",()=>{
 const audit=mission([check("sum",[input("A",2,"FCFA","assumption"),input("B",3,"FCFA","estimate")],5,"FCFA")]);
 assert.equal(audit.status,"incomplete");assert.ok(audit.issues.some(x=>x.code.endsWith("EVIDENCE_NOTE_MISSING")));
});
test("duplicate calculation ids fail",()=>{
 const c=check("sum",[input("A",1,"FCFA","verified","s"),input("B",2,"FCFA","verified","s")],3,"FCFA");
 const audit=mission([c,{...c,title:"duplicate"}]);
 assert.equal(audit.status,"failed");assert.ok(audit.issues.some(x=>x.code.endsWith("CALCULATION_ID_DUPLICATE")));
});
test("missing numeric input or reported result is incomplete",()=>{
 const audit=mission([check("divide",[input("A",10,"FCFA","verified","s"),input("B",null,"unit","missing")],null,"FCFA/unit")]);
 assert.equal(audit.status,"incomplete");assert.equal(audit.checks[0].calculatedResult,null);
});
test("explicit tolerance accepts rounded result but strict tolerance rejects it",()=>{
 const base=[input("A",2,"unit","verified","s"),input("B",3,"unit","verified","s")];
 const loose=mission([check("sum",base,5.01,"unit","loose",0.02)]);
 const strict=mission([check("sum",base,5.01,"unit","strict",0.001)]);
 assert.equal(loose.status,"passed");assert.equal(strict.status,"failed");
});
test("financial signals in outputs activate the audit",()=>{
 const audit=auditQuantitativeIntegrity({objective:"Étudier l'organisation",deliverables:["Budget prévisionnel de 2 500 000 FCFA sans calcul structuré"],calculations:[]});
 assert.equal(audit.required,true);assert.equal(audit.status,"incomplete");
});
test("safe source refs remove URL query strings",()=>{
 const audit=mission([check("sum",[input("A",1,"FCFA","verified","https://example.org/doc?token=secret"),input("B",2,"FCFA","verified","source-b")],3,"FCFA")]);
 assert.equal(audit.status,"passed");assert.equal(audit.checks[0].inputs[0].sourceRef,"https://example.org/doc");
});
