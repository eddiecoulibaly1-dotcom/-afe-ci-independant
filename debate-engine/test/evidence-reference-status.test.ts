import test from "node:test";
import assert from "node:assert/strict";
import {auditClaims} from "../src/evidence.js";
import type {Claim} from "../src/types.js";
const fact: Claim={id:"c1",statement:"Fait synthétique",type:"fact",confidence:0.99,evidenceRequired:false,evidenceRefs:[]};
test("missing source is distinguished from declared unverified source without certifying either",()=>{
 const missing=auditClaims([fact]);const declared=auditClaims([{...fact,evidenceRefs:["https://example.invalid/synthetic"]}]);
 assert.equal(missing.records[0].referenceStatus,"missing");assert.equal(declared.records[0].referenceStatus,"declared_unverified");
 for(const audit of [missing,declared]){assert.equal(audit.blocking,true);assert.equal(audit.confidence,0);assert.equal(audit.records[0].status,"unsupported");}
 assert.match(missing.nextTests[0],/Obtenir une référence/);assert.match(declared.nextTests[0],/Examiner indépendamment/);
});
test("malformed, empty, duplicate and manipulated claims fail closed",()=>{
 for(const claims of [[null], [42], [{}], [{...fact,evidenceRefs:["  "]}], [fact,fact], [{...fact,confidence:NaN}]])
  assert.throws(()=>auditClaims(claims as Claim[]),/AGENT_KERNEL/);
});
test("not-required hypotheses stay distinguishable from evidence-backed facts",()=>{
 const result=auditClaims([{...fact,type:"hypothesis",confidence:0.3}]);
 assert.equal(result.records[0].referenceStatus,"not_required");assert.equal(result.records[0].status,"not_required");
});
