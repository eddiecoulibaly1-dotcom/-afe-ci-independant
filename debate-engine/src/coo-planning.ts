export type CooWorkstream = {
  departmentSlug: string;
  missionTitle: string;
  objective: string;
  priority: number;
  dueInHours: number;
  tasks: Array<{ title: string; description: string; priority: number; dueInHours: number }>;
};

export function consolidateDepartmentWorkstreams<T extends CooWorkstream>(
  streams: T[]
): { workstreams: T[]; mergedDepartmentSlugs: string[] } {
  const grouped = new Map<string, T>();
  const merged = new Set<string>();

  for (const stream of streams) {
    const existing = grouped.get(stream.departmentSlug);
    if (!existing) {
      grouped.set(stream.departmentSlug, {
        ...stream,
        tasks: [...stream.tasks]
      });
      continue;
    }

    merged.add(stream.departmentSlug);
    const priorTitle = existing.missionTitle;
    existing.missionTitle = (priorTitle.slice(0, 190) + " (plan consolidé)").slice(0, 220);
    existing.objective = [
      existing.objective,
      "Volet complémentaire — " + stream.missionTitle + " : " + stream.objective
    ].filter(Boolean).join("\n\n");
    existing.tasks.push(...stream.tasks);
    // Keep the earliest deadline so consolidation never relaxes a commitment.
    existing.dueInHours = Math.min(existing.dueInHours, stream.dueInHours);
    // Preserve the first workstream's priority rather than guessing the priority scale.
  }

  return {
    workstreams: [...grouped.values()],
    mergedDepartmentSlugs: [...merged]
  };
}

export type CooRunReconciliationIssue = {
  code: string;
  severity: "warning" | "error";
  message: string;
};

export type CooRunReconciliation = {
  status: "consistent" | "incomplete" | "inconsistent";
  counts: {
    plannedWorkstreams: number;
    dispatchEntries: number;
    linkedMissions: number;
    recordedMissionsCreated: number;
    expectedTasks: number;
    actualTasks: number;
  };
  issues: CooRunReconciliationIssue[];
};

/** Read-only reconciliation of a persisted COO run against mission/task rows. */
export function reconcileCooRun(
  run: any,
  missions: any[],
  tasks: any[],
  departmentSlugs: Record<string, string> = {}
): CooRunReconciliation {
  const plan = run?.plan ?? {};
  const workstreams = Array.isArray(plan.workstreams) ? plan.workstreams : [];
  const dispatchEntries = Array.isArray(plan.dispatched) ? plan.dispatched : [];
  const runId = String(run?.id ?? "");
  const dispatchedIds = new Set(dispatchEntries.map((entry: any) => String(entry?.missionId ?? "")).filter(Boolean));
  const linkedMissions = missions.filter((mission: any) =>
    String(mission?.input_context?.cooRunId ?? "") === runId || dispatchedIds.has(String(mission?.id ?? ""))
  );
  const linkedIds = new Set(linkedMissions.map((mission: any) => String(mission.id)));
  const runTasks = tasks.filter((task: any) => linkedIds.has(String(task?.mission_id ?? "")));
  const issues: CooRunReconciliationIssue[] = [];
  const add = (code: string, severity: "warning" | "error", message: string) => issues.push({ code, severity, message });
  const bySlug = new Map<string, any[]>();
  for (const entry of dispatchEntries) {
    const slug = String(entry?.departmentSlug ?? "");
    const list = bySlug.get(slug) ?? [];
    list.push(entry);
    bySlug.set(slug, list);
  }
  const workstreamBySlug = new Map<string, any[]>();
  for (const stream of workstreams) {
    const slug = String(stream?.departmentSlug ?? "");
    const list = workstreamBySlug.get(slug) ?? [];
    list.push(stream);
    workstreamBySlug.set(slug, list);
  }
  const strict = run?.status === "dispatched";
  const missingSeverity: "warning" | "error" = strict ? "error" : "warning";

  for (const [slug, streams] of workstreamBySlug) {
    if (streams.length > 1) add("duplicate_workstream", "error", "Le plan contient plusieurs chantiers pour la direction " + slug + ".");
  }
  for (const [slug, entries] of bySlug) {
    if (entries.length > 1) add("duplicate_dispatch", "error", "Plusieurs entrées de dispatch existent pour la direction " + slug + ".");
  }
  const intentionallyNotDispatched = ["approval_required", "cancelled"].includes(String(run?.status ?? ""));
  if (!intentionallyNotDispatched) {
    for (const [slug] of workstreamBySlug) {
      if (!bySlug.has(slug)) add("missing_dispatch", missingSeverity, "Le chantier " + slug + " n'a pas d'entrée de dispatch persistée.");
    }
  }
  for (const entry of dispatchEntries) {
    const slug = String(entry?.departmentSlug ?? "");
    const missionId = String(entry?.missionId ?? "");
    const mission = missions.find((item: any) => String(item?.id ?? "") === missionId);
    if (!mission) {
      add("missing_mission", missingSeverity, "Mission référencée mais introuvable : " + missionId + ".");
      continue;
    }
    const actualRunId = String(mission?.input_context?.cooRunId ?? "");
    if (actualRunId !== runId) add("mission_run_mismatch", "error", "La mission " + missionId + " n'est pas reliée au run attendu (cooRunId=" + (actualRunId || "absent") + ").");
    const actualSlug = departmentSlugs[String(mission?.department_id ?? "")] ?? "";
    if (actualSlug && slug && actualSlug !== slug) add("mission_department_mismatch", "error", "La mission " + missionId + " est rattachée à " + actualSlug + " au lieu de " + slug + ".");
    const stream = workstreamBySlug.get(slug)?.[0];
    const expectedTaskCount = Array.isArray(stream?.tasks) ? stream.tasks.length : Number(entry?.taskCount ?? 0);
    if (stream && Number(entry?.taskCount) !== expectedTaskCount) add("dispatch_task_count_mismatch", "error", "Le dispatch " + slug + " annonce " + Number(entry?.taskCount ?? 0) + " tâche(s), le plan en prévoit " + expectedTaskCount + ".");
    const missionTasks = tasks.filter((task: any) => String(task?.mission_id ?? "") === missionId);
    if (missionTasks.length !== expectedTaskCount) add("task_count_mismatch", missingSeverity, "La mission " + missionId + " possède " + missionTasks.length + " tâche(s), contre " + expectedTaskCount + " attendue(s).");
    const expectedKeys = stream ? stream.tasks.map((_task: any, index: number) => runId + ":" + slug + ":task:" + index) : [];
    const actualKeys = missionTasks.map((task: any) => String(task?.coo_task_key ?? ""));
    if (stream && expectedKeys.length && expectedKeys.some((key: string) => !actualKeys.includes(key))) add("missing_task_key", missingSeverity, "Des clés de tâches attendues sont absentes pour la mission " + missionId + ".");
    if (stream && actualKeys.some((key: string) => key && !expectedKeys.includes(key))) add("unexpected_task_key", "error", "La mission " + missionId + " contient une clé de tâche étrangère au plan.");
    if (actualKeys.some((key: string) => !key)) add("task_key_missing", "error", "Au moins une tâche de la mission " + missionId + " n'a pas de clé COO.");
    if (new Set(actualKeys.filter(Boolean)).size !== actualKeys.filter(Boolean).length) add("duplicate_task_key", "error", "La mission " + missionId + " contient des clés COO dupliquées.");
    const contextTasks = Array.isArray(mission?.input_context?.cooTasks) ? mission.input_context.cooTasks : [];
    const contextTaskIds = contextTasks.map((task: any) => String(task?.id ?? "")).filter(Boolean);
    const actualTaskIds = missionTasks.map((task: any) => String(task?.id ?? "")).filter(Boolean);
    if (contextTasks.length !== expectedTaskCount || contextTaskIds.length !== actualTaskIds.length || contextTaskIds.some((id: string) => !actualTaskIds.includes(id))) {
      add("mission_task_context_mismatch", missingSeverity, "Le contexte cooTasks de la mission " + missionId + " ne correspond pas aux tâches réellement enregistrées.");
    }
  }
  for (const mission of linkedMissions) {
    if (!dispatchedIds.has(String(mission?.id ?? ""))) add("orphan_mission", "error", "Mission liée au run mais absente du registre de dispatch : " + String(mission?.id ?? "") + ".");
  }
  const recordedCount = Number(run?.missions_created ?? 0);
  if (recordedCount !== linkedMissions.length) add("mission_count_mismatch", missingSeverity, "Le run indique " + recordedCount + " mission(s) créée(s), alors que " + linkedMissions.length + " mission(s) sont reliées au run.");
  const expectedTasks = workstreams.reduce((sum: number, stream: any) => sum + (Array.isArray(stream?.tasks) ? stream.tasks.length : 0), 0);
  const counts = {
    plannedWorkstreams: workstreams.length,
    dispatchEntries: dispatchEntries.length,
    linkedMissions: linkedMissions.length,
    recordedMissionsCreated: recordedCount,
    expectedTasks,
    actualTasks: runTasks.length
  };
  return {
    status: issues.some(issue => issue.severity === "error") ? "inconsistent" : issues.length ? "incomplete" : "consistent",
    counts,
    issues
  };
}

export type CooDecisionRegisterEntry = {
  id: string;
  label: string;
  detail: string;
  required: boolean;
  status: "pending" | "approved" | "rejected";
  decision: "approve" | "reject" | null;
  note: string;
  decidedBy: string | null;
  decidedAt: string | null;
};

export type CooDecisionRegisterValidationIssue = { code: string; message: string };

const isCooDecisionTimestamp = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1\d|2[0-3]):[0-5]\d)$/.test(value) &&
  Number.isFinite(Date.parse(value));

export function validateCooDecisionRegister(
  runId: string,
  entries: unknown,
  expectedEntries?: CooDecisionRegisterEntry[],
  runCreatedAt?: string,
  validationNow?: string
): CooDecisionRegisterValidationIssue[] {
  const issues: CooDecisionRegisterValidationIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, message });
  const createdAtMs = runCreatedAt === undefined ? null : isCooDecisionTimestamp(runCreatedAt) ? Date.parse(runCreatedAt) : null;
  if (runCreatedAt !== undefined && createdAtMs === null) add("decision_register_run_created_at_invalid", "Le timestamp de création du run est invalide.");
  const nowMs = validationNow === undefined ? Date.now() : isCooDecisionTimestamp(validationNow) ? Date.parse(validationNow) : null;
  if (validationNow !== undefined && nowMs === null) add("decision_register_validation_now_invalid", "Le timestamp de validation est invalide.");
  if (typeof runId !== "string" || !runId.trim() || runId.length > 160) {
    add("decision_register_run_id_invalid", "L'identifiant de run du registre DG est invalide.");
    return issues;
  }
  if (!Array.isArray(entries) || entries.length > 21) {
    add("decision_register_shape", "Le registre DG doit être un tableau de 0 à 21 entrées.");
    return issues;
  }
  const prefix = runId + ":dg:";
  const ids = new Set<string>();
  const allowedFields = new Set(["id", "label", "detail", "required", "status", "decision", "note", "decidedBy", "decidedAt"]);
  for (const [index, raw] of entries.entries()) {
    const label = "Décision " + (index + 1);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      add("decision_register_entry_shape", label + " doit être un objet.");
      continue;
    }
    const entry = raw as any;
    if (Object.keys(entry).some(key => !allowedFields.has(key))) add("decision_register_field_unknown", label + " contient un champ non autorisé.");
    const id = entry.id;
    if (typeof id !== "string" || id.length > 200 || !id.startsWith(prefix)) {
      add("decision_register_id_invalid", label + " : ID hors périmètre du run.");
    } else {
      const suffix = id.slice(prefix.length);
      if (!(suffix === "sensitive" || (/^(?:0|[1-9]\d*)$/.test(suffix) && Number.isSafeInteger(Number(suffix))))) add("decision_register_id_invalid", label + " : suffixe d'ID invalide.");
      if (ids.has(id)) add("decision_register_id_duplicate", label + " : ID dupliqué.");
      ids.add(id);
      if (suffix === "sensitive" && entry.required !== true) add("decision_register_required_mismatch", "L'entrée sensible doit être obligatoire.");
      if (suffix !== "sensitive" && entry.required !== false) add("decision_register_required_mismatch", "Une entrée de suivi ordinaire ne peut pas être obligatoire.");
    }
    if (typeof entry.label !== "string" || !entry.label.trim() || entry.label.length > 1200) add("decision_register_label_invalid", label + " : libellé invalide.");
    if (typeof entry.detail !== "string" || entry.detail.length > 12000) add("decision_register_detail_invalid", label + " : détail invalide.");
    if (typeof entry.required !== "boolean") add("decision_register_required_invalid", label + " : required doit être booléen.");
    if (!["pending", "approved", "rejected"].includes(entry.status)) add("decision_register_status_invalid", label + " : statut invalide.");
    if (![null, "approve", "reject"].includes(entry.decision)) add("decision_register_decision_invalid", label + " : décision invalide.");
    if (typeof entry.note !== "string" || entry.note.length > 2000) add("decision_register_note_invalid", label + " : note invalide.");
    if (entry.status === "pending") {
      if (entry.decision !== null || entry.note !== "" || entry.decidedBy !== null || entry.decidedAt !== null) {
        add("decision_register_pending_metadata_invalid", label + " : une décision en attente ne peut contenir de métadonnées de décision.");
      }
    } else if (entry.status === "approved" || entry.status === "rejected") {
      const expectedDecision = entry.status === "approved" ? "approve" : "reject";
      if (entry.decision !== expectedDecision) add("decision_register_status_decision_mismatch", label + " : statut et décision contradictoires.");
      if (typeof entry.note !== "string" || entry.note.trim().length < 8 || entry.note.length > 2000) add("decision_register_note_invalid", label + " : motif de décision de 8 à 2 000 caractères requis.");
      if (typeof entry.decidedBy !== "string" || !entry.decidedBy.trim() || entry.decidedBy.length > 128) add("decision_register_decider_invalid", label + " : décideur invalide.");
      if (!isCooDecisionTimestamp(entry.decidedAt)) add("decision_register_timestamp_invalid", label + " : timestamp de décision invalide.");
      else {
        const decidedAtMs = Date.parse(entry.decidedAt);
        if (createdAtMs !== null && decidedAtMs < createdAtMs) add("decision_register_before_run", label + " : décision antérieure à la création du run.");
        if (nowMs !== null && decidedAtMs > nowMs + 5 * 60 * 1000) add("decision_register_future_timestamp", label + " : décision datée dans le futur au-delà de la tolérance de 5 minutes.");
      }
    }
  }
  if (expectedEntries) {
    if (entries.length !== expectedEntries.length) add("decision_register_expected_count_mismatch", "Le nombre d'entrées ne correspond pas aux décisions attendues.");
    for (const [index, expected] of expectedEntries.entries()) {
      const actual = entries[index] as any;
      if (!actual || actual.id !== expected.id || actual.label !== expected.label || actual.detail !== expected.detail || actual.required !== expected.required) {
        add("decision_register_expected_entry_mismatch", "L'entrée " + (index + 1) + " ne correspond pas au registre attendu pour ce run.");
      }
    }
  }
  return issues;
}


export type CooDecisionAuditIssue = { code: string; severity: "error" | "warning"; message: string };
export type CooDecisionAuditReconciliation = {
  status: "consistent" | "inconsistent" | "unverified";
  issues: CooDecisionAuditIssue[];
  checkedDecisions: number;
  expectedEvents: number;
  expectedAuditRows: number;
};

export function reconcileCooDecisionAudit(
  runId: string,
  cooAgentId: string | null | undefined,
  entries: unknown,
  events: unknown,
  auditRows: unknown,
  coverageTruncated = false
): CooDecisionAuditReconciliation {
  const issues: CooDecisionAuditIssue[] = [];
  const add = (code: string, message: string, severity: "error" | "warning" = "error") => issues.push({ code, severity, message });
  if (!Array.isArray(entries)) {
    add("decision_audit_register_invalid", "Le registre DG est absent ou mal formé.");
    return { status: "inconsistent", issues, checkedDecisions: 0, expectedEvents: 0, expectedAuditRows: 0 };
  }
  const register = entries as CooDecisionRegisterEntry[];
  const runEvents = (Array.isArray(events) ? events : []).filter((event: any) =>
    event?.event_type === "coo.orchestration.dg_decision" && event?.payload?.cooRunId === runId
  );
  const runAuditRows = (Array.isArray(auditRows) ? auditRows : []).filter((row: any) =>
    row?.action === "coo.orchestration.dg_decision" && row?.entity_type === "coo_run" && row?.entity_id === runId
  );
  for (const event of runEvents) {
    const decisionId = event?.payload?.decisionId;
    const entry = typeof decisionId === "string" ? register.find(item => item?.id === decisionId) : null;
    if (!entry || entry.status === "pending") add("decision_audit_event_orphan", "Un événement de décision DG ne correspond à aucune décision enregistrée.");
  }
  for (const row of runAuditRows) {
    const decisionId = row?.details?.decisionId;
    const entry = typeof decisionId === "string" ? register.find(item => item?.id === decisionId) : null;
    if (!entry || entry.status === "pending") add("decision_audit_record_orphan", "Une entrée d'audit DG ne correspond à aucune décision enregistrée.");
  }
  const decided = register.filter(entry => entry && ["approved", "rejected"].includes(entry.status));
  const skewMs = 5 * 60 * 1000;
  const checkTimestamp = (value: unknown, decidedAt: unknown, label: string, code: string) => {
    if (!isCooDecisionTimestamp(value) || !isCooDecisionTimestamp(decidedAt)) {
      add(code, label + " : timestamp invalide.");
      return;
    }
    if (Math.abs(Date.parse(value) - Date.parse(decidedAt)) > skewMs) add(code, label + " : timestamp trop éloigné de la décision DG.");
  };
  for (const entry of decided) {
    const eventMatches = runEvents.filter((event: any) => event?.payload?.decisionId === entry.id);
    const auditMatches = runAuditRows.filter((row: any) => row?.details?.decisionId === entry.id);
    if (eventMatches.length > 1) add("decision_audit_event_duplicate", "La décision " + entry.id + " possède plusieurs événements DG.");
    if (auditMatches.length > 1) add("decision_audit_record_duplicate", "La décision " + entry.id + " possède plusieurs entrées d'audit DG.");
    if (!coverageTruncated && eventMatches.length === 0) add("decision_audit_event_missing", "Événement DG manquant pour la décision " + entry.id + ".");
    if (!coverageTruncated && auditMatches.length === 0) add("decision_audit_record_missing", "Entrée d'audit manquante pour la décision " + entry.id + ".");
    for (const event of eventMatches as any[]) {
      const payload = event.payload ?? {};
      if (event.actor_type !== "human" || event.actor_id !== entry.decidedBy || event.agent_id !== cooAgentId) add("decision_audit_event_actor_mismatch", "L'acteur ou le COO associé à l'événement de la décision " + entry.id + " est incohérent.");
      if (payload.decision !== entry.decision || payload.required !== entry.required || payload.status !== entry.status || payload.note !== entry.note || payload.decisionId !== entry.id || payload.cooRunId !== runId) add("decision_audit_event_payload_mismatch", "Le contenu de l'événement ne correspond pas au registre DG pour " + entry.id + ".");
      checkTimestamp(event.created_at, entry.decidedAt, "Événement DG " + entry.id, "decision_audit_event_timestamp_mismatch");
    }
    for (const audit of auditMatches as any[]) {
      const details = audit.details ?? {};
      if (audit.actor_id !== entry.decidedBy || audit.action !== "coo.orchestration.dg_decision" || audit.entity_type !== "coo_run" || audit.entity_id !== runId) add("decision_audit_record_actor_mismatch", "L'acteur ou le périmètre de l'audit DG est incohérent pour " + entry.id + ".");
      if (details.decisionId !== entry.id || details.decision !== entry.decision || details.required !== entry.required || details.status !== entry.status) add("decision_audit_record_payload_mismatch", "Le contenu de l'audit ne correspond pas au registre DG pour " + entry.id + ".");
      checkTimestamp(audit.created_at, entry.decidedAt, "Audit DG " + entry.id, "decision_audit_record_timestamp_mismatch");
    }
    if (eventMatches.length && auditMatches.length && isCooDecisionTimestamp(eventMatches[0].created_at) && isCooDecisionTimestamp(auditMatches[0].created_at) && Math.abs(Date.parse(eventMatches[0].created_at) - Date.parse(auditMatches[0].created_at)) > skewMs) {
      add("decision_audit_timestamp_pair_mismatch", "L'événement et l'entrée d'audit de la décision " + entry.id + " sont trop éloignés dans le temps.");
    }
  }
  if (coverageTruncated) add("decision_audit_coverage_truncated", "La lecture des événements ou audits DG a atteint sa limite; les absences ne peuvent pas être conclues.", "warning");
  const hasErrors = issues.some(issue => issue.severity === "error");
  return {
    status: hasErrors ? "inconsistent" : coverageTruncated ? "unverified" : "consistent",
    issues,
    checkedDecisions: decided.length,
    expectedEvents: decided.length,
    expectedAuditRows: decided.length
  };
}

export function createCooDecisionRegister(
  runId: string,
  decisionsRequired: string[] = [],
  sensitiveItems: string[] = []
): CooDecisionRegisterEntry[] {
  const routine = decisionsRequired.filter(text => !/approbation humaine obligatoire/i.test(String(text ?? "")));
  const register: CooDecisionRegisterEntry[] = routine.map((label, index): CooDecisionRegisterEntry => ({
    id: runId + ":dg:" + index,
    label: String(label).trim().slice(0, 1200),
    detail: "",
    required: false,
    status: "pending",
    decision: null,
    note: "",
    decidedBy: null,
    decidedAt: null
  })).filter(entry => entry.label.length > 0);
  const sensitive = sensitiveItems.map(item => String(item).trim()).filter(Boolean);
  if (sensitive.length) register.push({
    id: runId + ":dg:sensitive",
    label: "Approbation DG obligatoire — délégation d’actions sensibles",
    detail: sensitive.map((item, index) => (index + 1) + ". " + item).join("\n").slice(0, 12000),
    required: true,
    status: "pending",
    decision: null,
    note: "",
    decidedBy: null,
    decidedAt: null
  });
  return register;
}

export function applyCooDecisionRegister(
  entries: CooDecisionRegisterEntry[],
  decisionId: string,
  decision: "approve" | "reject",
  note: string,
  decidedBy: string,
  decidedAt: string
): { entries: CooDecisionRegisterEntry[]; changed: boolean; target: CooDecisionRegisterEntry | null } {
  const target = entries.find(entry => entry.id === decisionId) ?? null;
  if (!target) return { entries, changed: false, target: null };
  const delimiter = decisionId.lastIndexOf(":dg:");
  const runId = delimiter > 0 ? decisionId.slice(0, delimiter) : "";
  const integrityIssues = validateCooDecisionRegister(runId, entries);
  if (integrityIssues.length) throw new Error("Registre DG invalide : " + integrityIssues.map(issue => issue.code).join(", "));
  if (target.status !== "pending") {
    if (target.decision === decision) return { entries, changed: false, target };
    throw new Error("Une décision DG déjà enregistrée ne peut pas être inversée.");
  }
  const updated = entries.map(entry => entry.id === decisionId ? {
    ...entry,
    status: decision === "approve" ? "approved" as const : "rejected" as const,
    decision,
    note: note.trim().slice(0, 2000),
    decidedBy,
    decidedAt
  } : entry);
  return { entries: updated, changed: true, target: updated.find(entry => entry.id === decisionId) ?? null };
}

export function hasPendingRequiredCooDecisions(entries: CooDecisionRegisterEntry[]): boolean {
  return entries.some(entry => entry.required && entry.status !== "approved");
}

export function hasRejectedRequiredCooDecisions(entries: CooDecisionRegisterEntry[]): boolean {
  return entries.some(entry => entry.required && entry.status === "rejected");
}

export type CooPlanValidationIssue = { code: string; message: string };
export type CooPlanValidationLimits = { maxWorkstreams: number; maxTasksPerWorkstream: number; maxTasksPerRun: number };

export function validateCooPlan(
  plan: any,
  limits: CooPlanValidationLimits,
  eligibleDepartmentSlugs: string[]
): CooPlanValidationIssue[] {
  const issues: CooPlanValidationIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, message });
  const eligible = new Set(eligibleDepartmentSlugs);
  const allowedPlanFields = new Set(["summary", "priority", "workstreams", "decisionsRequired", "assumptions", "decisionRegister"]);
  if (Object.keys(plan).some(key => !allowedPlanFields.has(key))) add("plan_field_unknown", "Le plan contient un champ non autorisé.");
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return [{ code: "plan_shape", message: "Le plan COO doit être un objet." }];
  if (typeof plan.summary !== "string" || plan.summary.trim().length < 10 || plan.summary.length > 1200) add("summary_invalid", "Le résumé doit contenir entre 10 et 1 200 caractères.");
  if (!Number.isInteger(plan.priority) || plan.priority < 1 || plan.priority > 5) add("priority_invalid", "La priorité globale doit être un entier de 1 à 5.");
  if (!Array.isArray(plan.workstreams) || plan.workstreams.length < 1 || plan.workstreams.length > limits.maxWorkstreams) {
    add("workstreams_limit", "Le nombre de chantiers doit être compris entre 1 et " + limits.maxWorkstreams + ".");
    return issues;
  }
  const departments = new Set<string>();
  let totalTasks = 0;
  for (const [index, stream] of plan.workstreams.entries()) {
    const label = "Chantier " + (index + 1);
    const allowedWorkstreamFields = new Set(["departmentSlug", "missionTitle", "objective", "priority", "dueInHours", "tasks"]);
    if (Object.keys(stream).some(key => !allowedWorkstreamFields.has(key))) add("workstream_field_unknown", label + " : champ non autorisé.");
    if (!stream || typeof stream !== "object" || Array.isArray(stream)) {
      add("workstream_shape", label + " doit être un objet.");
      continue;
    }
    const slug = typeof stream.departmentSlug === "string" ? stream.departmentSlug.trim() : "";
    if (!/^[a-z0-9-]{2,64}$/.test(slug)) add("department_slug_invalid", label + " : slug de direction invalide.");
    if (!eligible.has(slug)) add("department_not_eligible", label + " : la direction " + (slug || "(vide)") + " n'est pas éligible à cette exécution.");
    if (departments.has(slug)) add("department_duplicate", "Plusieurs chantiers restent associés à la direction " + slug + ".");
    departments.add(slug);
    if (typeof stream.missionTitle !== "string" || stream.missionTitle.trim().length < 5 || stream.missionTitle.length > 220) add("mission_title_invalid", label + " : titre requis (5 à 220 caractères).");
    if (typeof stream.objective !== "string" || stream.objective.trim().length < 20 || stream.objective.length > 12000) add("objective_invalid", label + " : objectif requis (20 à 12 000 caractères).");
    if (!Number.isInteger(stream.priority) || stream.priority < 1 || stream.priority > 5) add("workstream_priority_invalid", label + " : priorité entière de 1 à 5 requise.");
    if (!Number.isInteger(stream.dueInHours) || stream.dueInHours < 1 || stream.dueInHours > 720) add("workstream_deadline_invalid", label + " : échéance relative de 1 à 720 heures requise.");
    if (!Array.isArray(stream.tasks) || stream.tasks.length < 1 || stream.tasks.length > limits.maxTasksPerWorkstream) {
      add("task_count_limit", label + " : le nombre de tâches doit être compris entre 1 et " + limits.maxTasksPerWorkstream + ".");
      continue;
    }
    totalTasks += stream.tasks.length;
    const taskTitles = new Set<string>();
    for (const [taskIndex, task] of stream.tasks.entries()) {
      const taskLabel = label + ", tâche " + (taskIndex + 1);
      const allowedTaskFields = new Set(["title", "description", "priority", "dueInHours"]);
      if (Object.keys(task).some(key => !allowedTaskFields.has(key))) add("task_field_unknown", taskLabel + " : champ non autorisé.");
      if (!task || typeof task !== "object" || Array.isArray(task)) {
        add("task_shape", taskLabel + " doit être un objet.");
        continue;
      }
      if (typeof task.title !== "string" || task.title.trim().length < 5 || task.title.length > 220) add("task_title_invalid", taskLabel + " : titre requis (5 à 220 caractères).");
      if (typeof task.description !== "string" || task.description.trim().length < 20 || task.description.length > 6000) add("task_description_invalid", taskLabel + " : description requise (20 à 6 000 caractères).");
      if (!Number.isInteger(task.priority) || task.priority < 1 || task.priority > 5) add("task_priority_invalid", taskLabel + " : priorité entière de 1 à 5 requise.");
      if (!Number.isInteger(task.dueInHours) || task.dueInHours < 1 || task.dueInHours > 720) add("task_deadline_invalid", taskLabel + " : échéance relative de 1 à 720 heures requise.");
      if (Number.isInteger(task.dueInHours) && Number.isInteger(stream.dueInHours) && task.dueInHours > stream.dueInHours) add("task_deadline_after_mission", taskLabel + " : échéance de tâche postérieure à l'échéance du chantier.");
      const titleKey = typeof task.title === "string" ? task.title.trim().toLocaleLowerCase() : "";
      if (titleKey && taskTitles.has(titleKey)) add("task_title_duplicate", taskLabel + " : titre dupliqué dans le même chantier.");
      if (titleKey) taskTitles.add(titleKey);
    }
  }
  if (totalTasks > limits.maxTasksPerRun) add("total_task_limit", "Le plan prévoit " + totalTasks + " tâches, au-delà du plafond " + limits.maxTasksPerRun + ".");
  if (!Array.isArray(plan.decisionsRequired) || plan.decisionsRequired.length > 20 || plan.decisionsRequired.some((item: any) => typeof item !== "string" || item.trim().length < 1 || item.length > 1200)) add("decisions_invalid", "Les décisions requises doivent être une liste de 0 à 20 textes de 1 à 1 200 caractères.");
  if (!Array.isArray(plan.assumptions) || plan.assumptions.length > 20 || plan.assumptions.some((item: any) => typeof item !== "string" || item.trim().length < 1 || item.length > 1200)) add("assumptions_invalid", "Les hypothèses doivent être une liste de 0 à 20 textes de 1 à 1 200 caractères.");
  return issues;
}
