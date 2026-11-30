export type CooDependencyEdge = { id?: string | null; mission_id?: string | null; depends_on_mission_id?: string | null; created_at?: string | null };
export type CooDependencyMission = { id: string; title?: string | null; status?: string | null };
export type CooDependencyIntegrityIssue = { code: string; severity: "blocking" | "warning"; message: string; edgeIds?: string[]; missionIds?: string[] };
export function analyzeCooMissionDependencyGraph(edges:CooDependencyEdge[],missions:CooDependencyMission[]) {
  const issues:CooDependencyIntegrityIssue[]=[];
  const missionMap=new Map(missions.map(m=>[m.id,m]));
  const edgeCounts=new Map<string,CooDependencyEdge[]>();
  const adjacency=new Map<string,string[]>();
  for(const edge of edges){
    const source=String(edge.mission_id??""),target=String(edge.depends_on_mission_id??"");
    if(!source||!target){issues.push({code:"dependency_endpoint_missing",severity:"blocking",message:"Une dépendance possède un endpoint mission vide.",edgeIds:edge.id?[edge.id]:[],missionIds:[source,target].filter(Boolean)});continue;}
    if(source===target){issues.push({code:"dependency_self_reference",severity:"blocking",message:"Une mission ne peut pas être son propre prérequis.",edgeIds:edge.id?[edge.id]:[],missionIds:[source]});continue;}
    if(!missionMap.has(source)){issues.push({code:"dependency_source_orphan",severity:"blocking",message:"La mission source de la dépendance n’existe pas dans le workspace.",edgeIds:edge.id?[edge.id]:[],missionIds:[source]});}
    const prerequisite=missionMap.get(target);
    if(!prerequisite){issues.push({code:"dependency_prerequisite_missing",severity:"blocking",message:"Le prérequis référencé n’existe pas dans le workspace.",edgeIds:edge.id?[edge.id]:[],missionIds:[target]});}
    else if(["failed","cancelled"].includes(String(prerequisite.status))){issues.push({code:"dependency_terminal_prerequisite",severity:"warning",message:"Le prérequis est en échec ou annulé; la dépendance est non satisfaisable sans reprise.",edgeIds:edge.id?[edge.id]:[],missionIds:[source,target]});}
    const key=source+"=>"+target,items=edgeCounts.get(key)??[];items.push(edge);edgeCounts.set(key,items);
    const next=adjacency.get(source)??[];next.push(target);adjacency.set(source,next);
  }
  for(const [key,items] of edgeCounts)if(items.length>1){const [source,target]=key.split("=>");issues.push({code:"dependency_duplicate_edge",severity:"blocking",message:"Dépendance formelle dupliquée : "+source+" → "+target+".",edgeIds:items.map(x=>String(x.id??"")).filter(Boolean),missionIds:[source,target]});}
  const color=new Map<string,0|1|2>(),stack:string[]=[],cycles=new Set<string>();
  const visit=(node:string)=>{
    color.set(node,1);stack.push(node);
    for(const next of adjacency.get(node)??[]){
      if(color.get(next)===1){const start=stack.indexOf(next);const cycle=stack.slice(start).concat(next);const key=cycle.slice(0,-1).sort().join("|");if(!cycles.has(key)){cycles.add(key);issues.push({code:"dependency_cycle",severity:"blocking",message:"Cycle de dépendances détecté : "+cycle.join(" → ")+".",missionIds:[...new Set(cycle)]});}}
      else if(color.get(next)!==2)visit(next);
    }
    stack.pop();color.set(node,2);
  };
  for(const mission of missions)if(!color.has(mission.id))visit(mission.id);
  const blocking=issues.filter(issue=>issue.severity==="blocking"),warnings=issues.filter(issue=>issue.severity==="warning");
  return {
    contract:"afe-coo-dependency-integrity-v1",
    complete:blocking.length===0,
    status:blocking.length?"needs_repair":warnings.length?"warning":"healthy",
    edgeCount:edges.length,missionCount:missions.length,blockingCount:blocking.length,warningCount:warnings.length,
    cycleCount:issues.filter(issue=>issue.code==="dependency_cycle").length,
    duplicateEdgeCount:issues.filter(issue=>issue.code==="dependency_duplicate_edge").length,
    missingReferenceCount:issues.filter(issue=>["dependency_endpoint_missing","dependency_source_orphan","dependency_prerequisite_missing"].includes(issue.code)).length,
    issues
  };
}
