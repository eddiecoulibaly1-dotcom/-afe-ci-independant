export type CooMissionReportQualityInput = {
  summary?: string;
  analysis?: string;
  deliverables?: string[];
  risks?: string[];
  assumptions?: string[];
  recommendations?: string[];
  taskResults?: Array<{ taskId?: string; status?: string; progressPercent?: number | null; deliverable?: string; summary?: string; blockedReason?: string }>;
  expectedTaskIds?: string[];
  operationalTasks?: Array<{ id: string; status?: string }>;
  complianceComplete?: boolean;
  submissionEventPresent?: boolean;
  missionCompleted?: boolean;
  submissionConsistencyIssues?: string[];
};
export type CooMissionReportQualityIssue = {
  code: string;
  severity: "blocking" | "warning";
  message: string;
  taskId?: string;
};
function normalize(value:string):string {
  return value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu,"").replace(/[^a-z0-9]+/g," ").trim();
}
function add(issues:CooMissionReportQualityIssue[],code:string,severity:"blocking"|"warning",message:string,taskId?:string) {
  issues.push({code,severity,message,taskId});
}
function isPlaceholder(value:string):boolean {
  const key=normalize(value);
  return new Set(["todo","tbd","placeholder","a completer","a remplir","non fourni","non disponible","aucun livrable","pas de livrable","brouillon","draft","sample","lorem ipsum","en cours","livrable en cours","a produire"]).has(key) || /(^| )(todo|tbd|placeholder|a completer|a remplir|non fourni|non disponible|brouillon|draft|sample|lorem ipsum)( |$)/.test(key);
}
export function evaluateCooMissionReportQuality(input:CooMissionReportQualityInput) {
  const issues:CooMissionReportQualityIssue[]=[];
  const summary=input.summary??"",analysis=input.analysis??"",deliverables=input.deliverables??[],risks=input.risks??[],assumptions=input.assumptions??[],recommendations=input.recommendations??[];
  if(summary.trim().length<20)add(issues,"summary_insufficient","blocking","La synthèse doit comporter au moins 20 caractères substantiels.");
  if(analysis.trim().length<40)add(issues,"analysis_insufficient","blocking","L’analyse doit comporter au moins 40 caractères argumentés.");
  if(!deliverables.length)add(issues,"deliverables_missing","blocking","Aucun livrable concret de mission n’est enregistré.");
  deliverables.forEach((item,index)=>{if(item.trim().length<20)add(issues,"deliverable_too_short","blocking","Le livrable "+(index+1)+" est trop court pour être vérifiable.");});
  deliverables.forEach((item,index)=>{if(isPlaceholder(item))add(issues,"deliverable_placeholder","blocking","Le livrable "+(index+1)+" contient un texte provisoire ou un placeholder.");});
  const duplicateDeliverables=new Set<string>();
  const seenDeliverables=new Set<string>();
  deliverables.forEach((item,index)=>{const key=normalize(item);if(key&&seenDeliverables.has(key))duplicateDeliverables.add(String(index+1));else if(key)seenDeliverables.add(key);});
  if(duplicateDeliverables.size)add(issues,"duplicate_deliverables","blocking","Livrables dupliqués détectés : "+[...duplicateDeliverables].join(", ")+".");
  const expected=[...new Set(input.expectedTaskIds??[])].filter(Boolean);
  if(!expected.length)add(issues,"task_requirements_missing","blocking","Aucune tâche attendue n’est définie pour vérifier la couverture opérationnelle.");
  const results=input.taskResults??[],ops=input.operationalTasks??[];
  const resultIds=results.map(item=>String(item.taskId??""));
  const counts=new Map<string,number>();
  for(const id of resultIds)counts.set(id,(counts.get(id)??0)+1);
  for(const [id,count] of counts)if(!id||count>1)add(issues,"task_result_duplicate","blocking","Résultat de tâche dupliqué ou identifiant vide : "+(id||"sans ID")+".",id||undefined);
  const missing=expected.filter(id=>!counts.has(id));
  if(missing.length)add(issues,"task_results_missing","blocking","Résultats absents pour les tâches attendues : "+missing.join(", ")+".");
  const unexpected=resultIds.filter(id=>id&&!expected.includes(id));
  if(unexpected.length)add(issues,"task_results_unexpected","blocking","Résultats associés à des tâches non attendues : "+[...new Set(unexpected)].join(", ")+".");
  const opById=new Map(ops.map(task=>[task.id,task]));
  const taskDeliverableOwners=new Map<string,string[]>();
  for(const result of results){
    const id=String(result.taskId??"");
    const deliverable=String(result.deliverable??"").trim();
    const key=normalize(deliverable);
    if(key){
      const owners=taskDeliverableOwners.get(key)??[];
      owners.push(id||"sans ID");
      taskDeliverableOwners.set(key,owners);
    }
    if(result.status==="done"&&isPlaceholder(deliverable))add(issues,"task_done_deliverable_placeholder","blocking","Une tâche terminée ne peut pas utiliser un texte provisoire ou un placeholder comme livrable.",id);
  }
  for(const [key,owners] of taskDeliverableOwners){
    if(owners.length>1){
      const allDone=results.filter(result=>normalize(String(result.deliverable??""))===key).every(result=>result.status==="done");
      add(issues,"duplicate_task_deliverables",allDone?"blocking":"warning","Le même livrable est réutilisé par plusieurs tâches : "+[...new Set(owners)].join(", ")+".",owners[0]||undefined);
    }
  }
  for(const result of results){
    const id=String(result.taskId??"");
    if(result.status==="done"){
      if(Number(result.progressPercent)!==100)add(issues,"task_done_progress_mismatch","blocking","Une tâche déclarée terminée doit être à 100 %.",id);
      if((result.deliverable??"").trim().length<20)add(issues,"task_done_deliverable_missing","blocking","Une tâche terminée doit fournir un livrable concret d’au moins 20 caractères.",id);
      if(result.blockedReason?.trim())add(issues,"task_done_blocked_reason","blocking","Une tâche terminée ne doit pas conserver un motif de blocage.",id);
    }
    const op=opById.get(id);
    if(op&&result.status==="done"&&op.status!=="done")add(issues,"task_result_operational_mismatch","blocking","Le résultat déclare la tâche terminée mais le registre opérationnel n’est pas done.",id);
    if(op&&op.status==="done"&&result.status!=="done")add(issues,"task_operational_result_mismatch","blocking","Le registre opérationnel déclare done mais le résultat de mission ne confirme pas done.",id);
  }
  if(!input.complianceComplete)add(issues,"mandatory_requirements_unmet","blocking","La conformité aux exigences obligatoires n’est pas complète.");
  if(!risks.length)add(issues,"risks_section_empty","warning","Aucune section de risques renseignée; l’absence ne vaut pas absence de risque.");
  if(!assumptions.length)add(issues,"assumptions_section_empty","warning","Aucune hypothèse renseignée.");
  if(!recommendations.length)add(issues,"recommendations_section_empty","warning","Aucune recommandation/prochaine étape renseignée.");
  if(!input.submissionEventPresent)add(issues,"submission_provenance_missing",input.missionCompleted?"blocking":"warning","Événement de soumission/provenance manquant.");
  if((input.submissionConsistencyIssues??[]).length)add(issues,"submission_payload_mismatch",input.missionCompleted?"blocking":"warning","Le rapport de mission et l’événement de soumission divergent sur : "+(input.submissionConsistencyIssues??[]).join(", ")+".");
  const blockingCount=issues.filter(item=>item.severity==="blocking").length;
  const warningCount=issues.filter(item=>item.severity==="warning").length;
  const noContent=!summary.trim()&&!analysis.trim()&&!deliverables.length;
  return {
    contract:"afe-coo-mission-report-quality-v1",
    status:noContent?"not_started":blockingCount?"needs_revision":"ready_for_review",
    readyForReview:!noContent&&blockingCount===0,
    blockingCount,warningCount,issueCount:issues.length,
    blockingIssues:issues.filter(item=>item.severity==="blocking"),
    warnings:issues.filter(item=>item.severity==="warning"),
    issues,
    note:"Le contrôle qualité structurel ne remplace pas la revue indépendante, l’approbation DG/COO ni une validation des calculs métier. Les avertissements restent visibles; aucune preuve n’est inventée."
  };
}
