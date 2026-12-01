import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as ts from "typescript";
import { COO_MUTATION_ROUTE_INVENTORY } from "../src/coo-governance-route-inventory.js";

const cache = new Map<string, Promise<string>>();
const sourceUrl = (file: string) => new URL("../" + (file.startsWith("debate-engine/") ? file.slice(14) : file), import.meta.url);
async function source(file: string): Promise<string> {
  if (!cache.has(file)) cache.set(file, readFile(sourceUrl(file), "utf8"));
  return cache.get(file)!;
}
const compact = (s: string) => s.replaceAll(" ", "").replaceAll("\\n", "").replaceAll("\\t", "").replaceAll("\\r", "");
function parsed(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}
function ifNodes(file: ts.SourceFile): ts.IfStatement[] {
  const nodes: ts.IfStatement[] = [];
  const walk = (n: ts.Node) => { if (ts.isIfStatement(n)) nodes.push(n); ts.forEachChild(n, walk); };
  walk(file); return nodes;
}
function routeBranch(file: ts.SourceFile, route: typeof COO_MUTATION_ROUTE_INVENTORY[number]): string | null {
  const signature = compact(route.sourceSignatures[0]);
  const candidates = ifNodes(file).filter(n => compact(n.expression.getText()).includes(signature));
  if (!candidates.length) return null;
  return candidates.sort((a,b)=>a.thenStatement.getText().length-b.thenStatement.getText().length)[0].thenStatement.getText();
}
function functions(file: ts.SourceFile): Map<string,string> {
  const result = new Map<string,string>();
  const walk = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) result.set(n.name.text,n.body.getText());
    ts.forEachChild(n,walk);
  };
  walk(file); return result;
}
function called(branch: string, name: string): boolean { return compact(branch).includes(name+"("); }
function required(text: string, signature: string, label: string) {
  assert.ok(compact(text).includes(compact(signature)), label+" missing guard/evidence: "+signature);
}

test("E14.63: all ten workspace-governance mutations are route-bound and helper guards are verified", async () => {
  const entries = COO_MUTATION_ROUTE_INVENTORY.filter(e=>e.scope==="workspace-governance");
  assert.equal(entries.length,10);
  const file="debate-engine/src/team-platform.ts", text=await source(file), ast=parsed(file,text), helpers=functions(ast);
  for(const route of entries){
    const branch=routeBranch(ast,route);
    assert.ok(branch,route.id+" branch must be locatable from its inventory signature");
    const body=(name:string)=>{const b=helpers.get(name);assert.ok(b,route.id+" helper missing: "+name);return b!;};
    switch(route.id){
      case "workspace.create":
        assert.ok(called(branch,"createWorkspace"),"create route must invoke createWorkspace");
        required(body("createWorkspace"),"owner_id:a.id","workspace creator");
        required(body("createWorkspace"),'user_id:a.id,role:"owner"',"creator membership");
        required(body("createWorkspace"),"workspace.created","creation audit");
        break;
      case "workspace.settings.update":
        assert.ok(called(branch,"settings"),"settings route must invoke settings helper");
        required(body("settings"),'requireAccess(wid,a,"owner")',"settings helper");
        break;
      case "workspace.archive":
      case "workspace.restore":
        required(branch,'requireAccess(wid,actor,"owner")',route.id);
        required(branch,"audit(","archive/restore audit");
        break;
      case "workspace.member.role":
        assert.ok(called(branch,"memberRole"),"member-role route must invoke memberRole");
        required(body("memberRole"),"requireMemberManagement(wid,a)","memberRole helper");
        required(body("memberRole"),"canManageWorkspace(x.role,rows[0].role,next)","memberRole target-role check");
        break;
      case "workspace.member.remove":
        assert.ok(called(branch,"removeMember"),"member-remove route must invoke removeMember");
        required(body("removeMember"),"requireMemberManagement(wid,a)","removeMember helper");
        required(body("removeMember"),"canManageWorkspace(x.role,rows[0].role)","removeMember target-role check");
        break;
      case "workspace.invite.create":
        assert.ok(called(branch,"invite"),"invite route must invoke invite");
        required(body("invite"),"requireMemberManagement(wid,a)","invite helper");
        required(body("invite"),"canManageWorkspace(x.role,role,role)","invite role restrictions");
        required(body("invite"),"token_hash:hash(token)","invite token hashing");
        break;
      case "workspace.invite.accept":
        assert.ok(called(branch,"acceptInvite"),"accept route must invoke acceptInvite");
        required(body("acceptInvite"),"a.email.toLowerCase()","acceptInvite email binding");
        required(body("acceptInvite"),"accepted_at=is.null","acceptInvite pending state");
        required(body("acceptInvite"),"revoked_at=is.null","acceptInvite revoked state");
        required(body("acceptInvite"),"newDate(i.expires_at)<=newDate()","acceptInvite expiry");
        required(body("acceptInvite"),"accepted_by:a.id","acceptInvite actor binding");
        break;
      case "workspace.invite.revoke":
        required(branch,"requireMemberManagement(wid,actor)","invite revocation route");
        required(branch,"revoked_at:newDate().toISOString()","invite revocation state");
        required(branch,"audit(","invite revocation audit");
        break;
      case "workspace.role.create":
        assert.ok(called(branch,"roleCreate"),"custom-role route must invoke roleCreate");
        required(body("roleCreate"),"cooGovernanceCapabilities(x.role).manageWorkspaceRoles","roleCreate capability");
        required(body("roleCreate"),"created_by:a.id","roleCreate actor binding");
        break;
      default: assert.fail("Unrecognized workspace route "+route.id);
    }
  }
});

test("E14.63: all six internal-worker methods bind path, method, secret and Preview isolation before work", async () => {
  const entries=COO_MUTATION_ROUTE_INVENTORY.filter(e=>e.scope==="internal-worker");
  assert.equal(entries.length,6);
  const definitions=[
    {file:"debate-engine/src/coo-platform.ts",name:"handleCooReportWorker",path:"/internal/coo-report-worker",secret:"if(!validSecret)",unauthorized:"send(res,401",denied:"send(res,503",isolation:"if(!cooWorkerExecutionAllowed())",work:"try{constrows=awaitdb<any[]>(\"afe_coo_settings"},
    {file:"debate-engine/src/coo-dependency-engine.ts",name:"handleCooDependencyWorker",path:"/internal/coo-dependency-worker",secret:"if(!valid)",unauthorized:"send(res,401",denied:"send(res,503",isolation:"if(!isCooWorkerExecutionAllowed(",work:"try{constpolicies=awaitdb<any[]>(\"afe_coo_escalation_policies"},
    {file:"debate-engine/src/autonomous-agents/worker.ts",name:"handleAgentWorker",path:"/internal/agent-worker",secret:"if(!sameSecret(token,c.secret))",unauthorized:"res.writeHead(401",denied:"res.writeHead(503",isolation:"if(!isCooWorkerExecutionAllowed(",work:"lettick:WorkerTick|undefined;try{"}
  ];
  for(const d of definitions){
    const text=await source(d.file),ast=parsed(d.file,text),body=functions(ast).get(d.name);
    assert.ok(body,d.name+" handler declaration missing");
    const c=compact(body);
    required(c,"path!=="+JSON.stringify(d.path),d.name+" exact path");
    required(c,'["GET","POST"].includes(req.method??"GET")',d.name+" allowed methods");
    required(c,"res.writeHead(405",d.name+" method rejection");
    required(c,d.secret,d.name+" bearer-secret rejection");
    required(c,d.unauthorized,d.name+" unauthorized response");
    required(c,d.isolation,d.name+" Preview/DB isolation gate");
    required(c,d.denied,d.name+" isolation fail-closed response");
    required(c,d.work,d.name+" guarded worker entry");
    const pathPos=c.indexOf("path!=="+JSON.stringify(d.path));
    const secretPos=c.indexOf(d.secret);
    const isolationPos=c.indexOf(d.isolation);
    const workPos=c.indexOf(d.work);
    assert.ok(pathPos>=0&&pathPos<secretPos,d.name+" path guard must precede authentication");
    assert.ok(secretPos>=0&&secretPos<isolationPos,d.name+" authentication must precede Preview isolation check");
    assert.ok(isolationPos>=0&&isolationPos<workPos,d.name+" isolation must precede execution");
    if(d.name!=="handleAgentWorker") required(c,"timingsafeequal",d.name+" constant-time secret comparison");
  }
  const agent=await source("debate-engine/src/autonomous-agents/worker.ts");
  required(compact(agent),"functionsameSecret(a:string,b:string){constx=Buffer.from(a),y=Buffer.from(b);returnx.length===y.length&&timingsafeequal(x,y)","agent constant-time secret helper");
});
