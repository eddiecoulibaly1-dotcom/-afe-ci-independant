import { agentSystem, assertExactIds, isPlainRecord } from "./agent-kernel.js";

const WORKER_RULES = "Analyse et produis un livrable concret. Distingue faits, hypothèses et recommandations. Un task_result exactement par taskId assigné; aucun identifiant nouveau. Une tâche done exige un livrable concret et 100 %. Une tâche blocked exige un motif. Ne déclare aucune action externe exécutée. Si aucune tâche COO n'est assignée, retourne task_results vide.";
// Mapping to existing organizational responsibilities. No new role or privilege is granted.
export const COO_ROLE_RULES: Readonly<Record<string,string>> = Object.freeze({
  "direction-operations": "Coordonne les objectifs, ressources, dépendances et jalons. La DG reste l'autorité humaine.",
  "strategie-developpement": "Évalue des orientations et scénarios, avec hypothèses et critères mesurables.",
  "secretariat-general": "Documente responsables, échéances, dépendances et critères d'acceptation.",
  "operations-missions": "Analyse la faisabilité, la continuité et les blocages opérationnels.",
  "finance-investissements": "Présente les montants en FCFA si pertinent, précise unités et hypothèses; aucun engagement financier.",
  "risques-controle": "Identifie risques, contrôles, impacts et escalades sans subordonner les conclusions au COO.",
  "gouvernance-conformite": "Identifie obligations et limites de vérification; aucune certification juridique.",
  "evidence-intelligence": "Distingue provenance, citation exacte, date, pertinence et donnée non vérifiée.",
  "audit-qualite": "Définis tests et critères de recette; ne transforme jamais une simulation en preuve réelle.",
  "documentation-reporting": "Sépare faits, réserves, actions proposées et décisions humaines attendues.",
  "infrastructure-securite": "Propose l'architecture, les tests et les barrières d'accès; aucun secret ni changement externe.",
  "audit-interne": "Préserve l'audit indépendant, formule les réserves et escalade les anomalies.",
  "arbitrage-independant": "Arbitre sans remplacer l'autorité de validation humaine."
});

const AGENT_DEPARTMENT: Readonly<Record<string,string>> = Object.freeze({
  "afe-ci-coo":"direction-operations","afe-ci-strategie":"strategie-developpement",
  "afe-ci-finance-investissements":"finance-investissements",
  "directeur-risques-controle":"risques-controle","directeur-gouvernance-conformite":"gouvernance-conformite",
  "directeur-evidence-intelligence":"evidence-intelligence","directeur-secretariat-general":"secretariat-general",
  "directeur-operations-missions":"operations-missions","directeur-audit-qualite":"audit-qualite",
  "directeur-documentation-reporting":"documentation-reporting","directeur-technologie-innovation":"infrastructure-securite",
  "directeur-audit-interne":"audit-interne","arbitre-independant-afe-ci":"arbitrage-independant"
});

export function cooPlanningSystem(existing: string): string {
  return agentSystem("COO IA / planificateur", "Planifie seulement les tâches nécessaires, dans les limites et la liste d'identifiants de directions autorisées par le serveur. N'attribue jamais de droits ni de validation humaine. Préserve contrôles indépendants et décisions DG.", existing);
}

export function cooWorkerSystem(mandate: string, instructions: string, departmentSlug?: unknown): string {
  const slug = typeof departmentSlug === "string" ? departmentSlug : "";
  const key = Object.hasOwn(AGENT_DEPARTMENT,slug) ? AGENT_DEPARTMENT[slug] : slug;
  const specialized = Object.hasOwn(COO_ROLE_RULES,key) ? COO_ROLE_RULES[key] : "Reste strictement dans le mandat opérationnel assigné.";
  return agentSystem("Agent opérationnel COO", specialized + "\n" + WORKER_RULES, mandate + "\n" + instructions);
}

/** Permanent invalid input must be rejected before invoking a paid provider. */
export function assertCooMissionInput(inputContext: unknown): readonly string[] {
  const rawTasks = isPlainRecord(inputContext) ? inputContext.cooTasks : undefined;
  if (rawTasks === undefined) return [];
  if (!Array.isArray(rawTasks) || rawTasks.length > 100 || rawTasks.some(x => !isPlainRecord(x))) {
    throw new Error("AGENT_KERNEL_INVALID_TASK_CONTEXT");
  }
  const ids = rawTasks.map(x => (x as Record<string,unknown>).id);
  try { assertExactIds(ids, ids); } catch { throw new Error("AGENT_KERNEL_INVALID_TASK_CONTEXT"); }
  return ids as string[];
}

/** Runs before deliberation, deliverable events or review. Input context is not an approval. */
export function assertCooMissionResult(result: unknown, inputContext: unknown): void {
  if (!isPlainRecord(result)) throw new Error("AGENT_KERNEL_INVALID_RESULT");
  const allowed = ["summary","analysis","deliverables","risks","next_steps","assumptions","task_results"];
  if (Object.keys(result).some(key => !allowed.includes(key))) throw new Error("AGENT_KERNEL_UNEXPECTED_FIELD");
  if (typeof result.summary !== "string" || typeof result.analysis !== "string" ||
      result.summary.trim().length < 20 || result.analysis.trim().length < 40) throw new Error("AGENT_KERNEL_INVALID_REPORT");
  for (const key of ["deliverables","risks","next_steps","assumptions"]) {
    const value = result[key];
    if (!Array.isArray(value) || value.length > 100 || value.some(item => typeof item !== "string" || item.length > 20000)) throw new Error("AGENT_KERNEL_INVALID_REPORT_LIST");
  }
  if (!(result.deliverables as string[]).length || (result.deliverables as string[]).some(text => text.trim().length < 20)) throw new Error("AGENT_KERNEL_MISSING_DELIVERABLE");
  const expected = assertCooMissionInput(inputContext);
  const actual = result.task_results;
  if (!Array.isArray(actual) || actual.length > 100) throw new Error("AGENT_KERNEL_INVALID_TASKS");
  for (const task of actual) {
    if (!isPlainRecord(task) || Object.keys(task).some(k => !["taskId","status","progressPercent","blockedReason","summary","deliverable"].includes(k)) ||
        !["done","in_progress","blocked"].includes(task.status as string) ||
        typeof task.progressPercent !== "number" || !Number.isInteger(task.progressPercent) || task.progressPercent < 0 || task.progressPercent > 100 ||
        typeof task.blockedReason !== "string" || typeof task.summary !== "string" || typeof task.deliverable !== "string" ||
        [task.blockedReason,task.summary,task.deliverable].some(x => x.length > 20000)) throw new Error("AGENT_KERNEL_INVALID_TASK_RESULT");
    if (task.status === "done" && (task.progressPercent !== 100 || task.deliverable.trim().length < 20)) throw new Error("AGENT_KERNEL_UNSUBSTANTIATED_COMPLETION");
    if (task.status !== "done" && task.progressPercent === 100) throw new Error("AGENT_KERNEL_INCONSISTENT_PROGRESS");
    if (task.status === "blocked" && !task.blockedReason.trim()) throw new Error("AGENT_KERNEL_MISSING_BLOCK_REASON");
  }
  assertExactIds(expected,actual.map(x=>x.taskId));
}
