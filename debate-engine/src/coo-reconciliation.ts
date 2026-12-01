export type CooReconciliationSeverity = "critical" | "high" | "medium" | "low";

export type CooReconciliationFinding = {
  code: string;
  severity: CooReconciliationSeverity;
  runId?: string;
  missionId?: string;
  taskId?: string;
  title: string;
  details: string;
  recommendation: string;
};

export type CooReconciliationRun = {
  id: string;
  status: string;
  missions_created?: number | null;
  plan?: { dispatched?: Array<{ missionId?: string; taskCount?: number; departmentSlug?: string }> } | null;
  created_at?: string | null;
  completed_at?: string | null;
};

export type CooReconciliationMission = {
  id: string;
  status: string;
  progress_percent?: number | null;
  created_at?: string | null;
  input_context?: Record<string, unknown> | null;
  result?: {
    task_results?: Array<{ taskId?: string; status?: string; progressPercent?: number; deliverable?: string }> | null;
    coo_review?: { status?: string; closureEligible?: boolean } | null;
  } | null;
};

export type CooReconciliationTask = {
  id: string;
  mission_id?: string | null;
  status: string;
  progress_percent?: number | null;
  blocked_reason?: string | null;
};

export type CooReconciliationEvent = {
  id?: string;
  mission_id?: string | null;
  event_type: string;
  created_at?: string | null;
  payload?: Record<string, unknown> | null;
};

export type CooReconciliationCoverage = {
  since?: string;
  generatedAt?: string;
  runsTruncated?: boolean;
  missionsTruncated?: boolean;
  tasksTruncated?: boolean;
  eventsTruncated?: boolean;
};

function evidenceIsValid(result: unknown): result is { status: "done"; progressPercent: number; deliverable: string } {
  if (!result || typeof result !== "object") return false;
  const item = result as Record<string, unknown>;
  return item.status === "done" && Number(item.progressPercent) === 100 &&
    typeof item.deliverable === "string" && item.deliverable.trim().length >= 20;
}

function plannedDispatches(run: CooReconciliationRun) {
  return Array.isArray(run.plan?.dispatched) ? run.plan!.dispatched! : [];
}

export function buildCooRunReconciliation(input: {
  runs: CooReconciliationRun[];
  missions: CooReconciliationMission[];
  tasks: CooReconciliationTask[];
  events: CooReconciliationEvent[];
  coverage?: CooReconciliationCoverage;
}) {
  const { runs, missions, tasks, events } = input;
  const coverage = input.coverage ?? {};
  const findings: CooReconciliationFinding[] = [];
  const missionById = new Map(missions.map(m => [m.id, m]));
  const tasksByMission = new Map<string, CooReconciliationTask[]>();
  for (const task of tasks) {
    if (!task.mission_id) continue;
    const list = tasksByMission.get(task.mission_id) ?? [];
    list.push(task);
    tasksByMission.set(task.mission_id, list);
  }
  const eventsByMission = new Map<string, CooReconciliationEvent[]>();
  for (const event of events) {
    if (!event.mission_id) continue;
    const list = eventsByMission.get(event.mission_id) ?? [];
    list.push(event);
    eventsByMission.set(event.mission_id, list);
  }

  const runMissionIds = new Set<string>();
  let findingsTruncated = false;
  const add = (finding: CooReconciliationFinding) => {
    if (findings.length < 500) findings.push(finding);
    else findingsTruncated = true;
  };

  const runIdCounts = new Map<string, number>();
  for (const run of runs) runIdCounts.set(run.id, (runIdCounts.get(run.id) ?? 0) + 1);
  for (const [runId, count] of runIdCounts) {
    if (count > 1) add({
      code: "RUN_DUPLICATE_ID",
      severity: coverage.runsTruncated ? "medium" : "high",
      runId,
      title: "Identifiant de run dupliqué dans le snapshot",
      details: `Le snapshot contient ${count} lignes avec le même identifiant de run.`,
      recommendation: "Vérifier la pagination et l'intégrité du read-back avant toute reprise ou clôture."
    });
  }

  const missionIdCounts = new Map<string, number>();
  for (const mission of missions) missionIdCounts.set(mission.id, (missionIdCounts.get(mission.id) ?? 0) + 1);
  for (const [missionId, count] of missionIdCounts) {
    if (count > 1) add({
      code: "MISSION_DUPLICATE_ID",
      severity: coverage.missionsTruncated ? "medium" : "high",
      missionId,
      title: "Identifiant de mission dupliqué dans le snapshot",
      details: `Le snapshot contient ${count} lignes avec le même identifiant de mission.`,
      recommendation: "Vérifier le read-back, les jointures et la pagination; ne pas appliquer de réparation automatique."
    });
  }

  const knownRunIds = new Set(runs.map(run => run.id));
  for (const mission of missions) {
    const runRef = mission.input_context?.cooRunId;
    if (runRef != null && (typeof runRef !== "string" || !knownRunIds.has(runRef))) add({
      code: "MISSION_LINKED_TO_UNKNOWN_RUN",
      severity: coverage.runsTruncated ? "medium" : "high",
      missionId: mission.id,
      runId: typeof runRef === "string" ? runRef : undefined,
      title: "Mission liée à un run absent ou mal formé",
      details: typeof runRef === "string"
        ? `La mission référence le run ${runRef}, absent du snapshot récupéré.`
        : "La référence cooRunId de la mission n'est pas une chaîne valide.",
      recommendation: "Vérifier la couverture du read-back et la relation mission/run avant toute reprise."
    });
  }

  for (const run of runs) {
    const dispatches = plannedDispatches(run);
    const plannedIds = dispatches.map(x => x.missionId).filter((id): id is string => typeof id === "string" && id.length > 0);
    const plannedIdCounts = new Map<string, number>();
    for (const missionId of plannedIds) plannedIdCounts.set(missionId, (plannedIdCounts.get(missionId) ?? 0) + 1);
    for (const [missionId, count] of plannedIdCounts) {
      if (count > 1) add({
        code: "RUN_DUPLICATE_DISPATCH_MISSION_ID",
        severity: "high",
        runId: run.id,
        missionId,
        title: "Mission dupliquée dans le plan de dispatch",
        details: `Le plan référence la même mission ${count} fois.`,
        recommendation: "Vérifier le plan et les clés idempotentes avant de reprendre le run."
      });
    }
    const linkedMissions = missions.filter(m => m.input_context?.cooRunId === run.id);
    const actualIds = new Set(linkedMissions.map(m => m.id));
    linkedMissions.forEach(m => runMissionIds.add(m.id));
    const expectedCount = dispatches.length > 0 ? dispatches.length : Number(run.missions_created ?? 0);
    const recordedCount = Number(run.missions_created ?? 0);

    if (linkedMissions.length !== recordedCount) {
      add({
        code: "RUN_MISSION_COUNT_MISMATCH",
        severity: coverage.missionsTruncated ? "medium" : "high",
        runId: run.id,
        title: "Le compteur de missions du run ne correspond pas aux missions liées",
        details: `Le run indique ${recordedCount} mission(s), mais ${linkedMissions.length} mission(s) liée(s) ont été retrouvées.`,
        recommendation: "Vérifier la création atomique, la reprise de dispatch et la liaison cooRunId avant toute clôture ou reprise."
      });
    }

    if (expectedCount > linkedMissions.length) {
      add({
        code: "RUN_MISSION_MISSING",
        severity: coverage.missionsTruncated ? "medium" : "high",
        runId: run.id,
        title: "Mission attendue manquante dans le run",
        details: `Le plan prévoit ${expectedCount} mission(s), ${linkedMissions.length} sont retrouvées.`,
        recommendation: "Réconcilier les dispatchs du plan et les missions persistées; ne pas relancer aveuglément une création sans idempotence."
      });
    }

    for (const missionId of plannedIds) {
      if (!actualIds.has(missionId)) {
        add({
          code: "RUN_PLANNED_MISSION_NOT_FOUND",
          severity: coverage.missionsTruncated ? "medium" : "high",
          runId: run.id,
          missionId,
          title: "Mission référencée par le dispatch introuvable",
          details: "Le plan du run référence une mission qui n'a pas été retrouvée dans le périmètre workspace.",
          recommendation: "Inspecter l'état de la transaction atomique et l'historique de reprise avant de créer une mission de remplacement."
        });
      }
    }

    if (run.status === "planning" && run.created_at && Date.now() - Date.parse(run.created_at) > 15 * 60 * 1000) {
      add({
        code: "RUN_STALE_PLANNING",
        severity: "medium",
        runId: run.id,
        title: "Run COO bloqué en planification",
        details: "Le run reste en statut planning depuis plus de 15 minutes.",
        recommendation: "Vérifier l'exécution de l'orchestrateur, l'enregistrement du plan et la transition vers dispatch."
      });
    }

    if (run.status === "failed" && linkedMissions.length > 0) {
      add({
        code: "RUN_FAILED_WITH_DISPATCHED_MISSIONS",
        severity: "medium",
        runId: run.id,
        title: "Run en échec avec des missions déjà créées",
        details: `Le run est failed alors que ${linkedMissions.length} mission(s) liée(s) existent.`,
        recommendation: "Contrôler la reprise partielle et réconcilier le statut du run sans réexécuter les dispatchs déjà persistés."
      });
    }
  }

  const taskIdCounts = new Map<string, number>();
  for (const task of tasks) taskIdCounts.set(task.id, (taskIdCounts.get(task.id) ?? 0) + 1);
  for (const [taskId, count] of taskIdCounts) {
    if (count > 1) add({
      code: "TASK_DUPLICATE_ID",
      severity: coverage.tasksTruncated ? "medium" : "high",
      taskId,
      title: "Identifiant de tâche dupliqué dans le snapshot",
      details: `Le snapshot contient ${count} lignes avec le même identifiant de tâche.`,
      recommendation: "Vérifier le read-back et la pagination; ne pas considérer ce snapshot comme réconcilié."
    });
  }

  for (const task of tasks) {
    if ((task.status === "done" && task.progress_percent !== 100) ||
        (task.progress_percent === 100 && task.status !== "done")) add({
      code: "TASK_STATUS_PROGRESS_MISMATCH",
      severity: coverage.tasksTruncated ? "medium" : "high",
      taskId: task.id,
      missionId: task.mission_id ?? undefined,
      title: "Statut et progression de tâche incohérents",
      details: `Statut ${task.status}; progression ${task.progress_percent ?? "inconnue"} %.`,
      recommendation: "Réconcilier le statut et la progression persistés avant d'accepter ou de redispatcher la tâche."
    });
    if (task.mission_id && !missionById.has(task.mission_id)) {
      add({
        code: "ORPHAN_TASK",
        severity: coverage.missionsTruncated ? "medium" : "high",
        missionId: task.mission_id,
        taskId: task.id,
        title: "Tâche orpheline",
        details: "La tâche référence une mission absente du jeu de missions récupéré.",
        recommendation: "Vérifier l'intégrité de la relation mission/tâche et la couverture de lecture avant toute réparation."
      });
    }
  }

  for (const run of runs) {
    const dispatchByMission = new Map(plannedDispatches(run).filter(x => typeof x.missionId === "string").map(x => [x.missionId as string, Number(x.taskCount ?? 0)]));
    const linkedMissions = missions.filter(m => m.input_context?.cooRunId === run.id);
    for (const mission of linkedMissions) {
      if (mission.status === "completed" && mission.progress_percent !== 100) add({
        code: "MISSION_COMPLETED_PROGRESS_MISMATCH",
        severity: coverage.missionsTruncated ? "medium" : "high",
        runId: run.id,
        missionId: mission.id,
        title: "Mission terminée avec progression non complète",
        details: `La mission est completed mais la progression est ${mission.progress_percent ?? "inconnue"} %.`,
        recommendation: "Réconcilier le statut et la progression de la mission avant toute clôture validée."
      });
      const linkedTasks = tasksByMission.get(mission.id) ?? [];
      const expectedTasks = dispatchByMission.get(mission.id) ?? (Array.isArray(mission.input_context?.cooTasks) ? (mission.input_context!.cooTasks as unknown[]).length : null);
      const missionEvents = eventsByMission.get(mission.id) ?? [];
      const hasEvent = (type: string) => missionEvents.some(e => e.event_type === type);
      const resultTasks = Array.isArray(mission.result?.task_results) ? mission.result!.task_results! : [];
      const evidenceByTaskId = new Map<string, typeof resultTasks[number]>();
      let duplicateEvidence = false;
      for (const evidence of resultTasks) {
        const taskId = typeof evidence.taskId === "string" ? evidence.taskId : "";
        if (!taskId || evidenceByTaskId.has(taskId)) duplicateEvidence = true;
        else evidenceByTaskId.set(taskId, evidence);
      }

      if (expectedTasks !== null && expectedTasks !== linkedTasks.length) {
        add({
          code: "MISSION_TASK_COUNT_MISMATCH",
          severity: coverage.tasksTruncated ? "medium" : "high",
          runId: run.id,
          missionId: mission.id,
          title: "Nombre de tâches différent du dispatch",
          details: `Le dispatch prévoit ${expectedTasks} tâche(s), ${linkedTasks.length} sont retrouvées.`,
          recommendation: "Réconcilier la transaction de création des tâches et l'état de reprise avant de redispatcher."
        });
      }

      if (mission.status === "completed" && linkedTasks.some(t => t.status !== "done")) {
        add({
          code: "MISSION_COMPLETED_WITH_INCOMPLETE_TASKS",
          severity: "high",
          runId: run.id,
          missionId: mission.id,
          title: "Mission terminée avec des tâches non terminées",
          details: `Tâches non done : ${linkedTasks.filter(t => t.status !== "done").length}.`,
          recommendation: "Reprendre la cohérence des statuts mission/tâches; ne pas considérer la mission comme vérifiée."
        });
      }

      for (const task of linkedTasks) {
        if (task.status === "done" && !evidenceIsValid(evidenceByTaskId.get(task.id))) {
          add({
            code: "TASK_DONE_WITHOUT_EVIDENCE",
            severity: "high",
            runId: run.id,
            missionId: mission.id,
            taskId: task.id,
            title: "Tâche terminée sans preuve de livrable",
            details: "Le statut de la tâche est done, mais le résultat mission ne contient pas de preuve valide (done, 100 %, livrable substantiel).",
            recommendation: "Demander une preuve concrète ou réouvrir la tâche; ne pas accepter la clôture sur le seul statut."
          });
        }
      }

      const taskIds = new Set(linkedTasks.map(t => t.id));
      const unexpectedEvidenceIds = [...evidenceByTaskId.keys()].filter(id => !taskIds.has(id));
      const evidenceCoverageGap = duplicateEvidence || unexpectedEvidenceIds.length > 0 ||
        evidenceByTaskId.size !== linkedTasks.length || linkedTasks.some(t => !evidenceByTaskId.has(t.id));
      if (mission.status === "completed" && evidenceCoverageGap) {
        add({
          code: "MISSION_TASK_EVIDENCE_COVERAGE_GAP",
          severity: "high",
          runId: run.id,
          missionId: mission.id,
          title: "Couverture des preuves de tâches incomplète",
          details: duplicateEvidence ? "Le résultat contient des taskId vides ou dupliqués." : unexpectedEvidenceIds.length > 0 ? "Le résultat contient des taskId qui ne correspondent à aucune tâche persistée." : "Le nombre ou la couverture des task_results ne correspond pas aux tâches persistées.",
          recommendation: "Réconcilier les taskId du résultat avec les tâches persistées avant d'accepter la mission."
        });
      }

      if (mission.status === "completed" && !hasEvent("mission.deliverables.submitted")) {
        add({
          code: "MISSION_COMPLETED_WITHOUT_DELIVERABLE_EVENT",
          severity: coverage.eventsTruncated ? "medium" : "high",
          runId: run.id,
          missionId: mission.id,
          title: "Mission terminée sans événement de soumission",
          details: "Le journal ne contient pas mission.deliverables.submitted dans la fenêtre de lecture.",
          recommendation: "Vérifier la persistance du livrable et l'audit worker avant de considérer la mission comme conforme."
        });
      }

      if (mission.status === "completed" && !hasEvent("mission.evidence.reviewed")) {
        add({
          code: "MISSION_COMPLETED_WITHOUT_REVIEW_EVENT",
          severity: coverage.eventsTruncated ? "medium" : "high",
          runId: run.id,
          missionId: mission.id,
          title: "Mission terminée sans événement de revue indépendante",
          details: "Le journal ne contient pas mission.evidence.reviewed dans la fenêtre de lecture.",
          recommendation: "Vérifier la revue indépendante et la décision COO; ne pas assimiler le résultat agent à une validation."
        });
      }

      if (mission.status === "paused" && mission.result?.coo_review?.status === "pending" && !hasEvent("mission.awaiting_coo_validation")) {
        add({
          code: "MISSION_PENDING_REVIEW_WITHOUT_AUDIT_EVENT",
          severity: coverage.eventsTruncated ? "medium" : "high",
          runId: run.id,
          missionId: mission.id,
          title: "Mission en attente de validation sans événement d'audit",
          details: "Le résultat indique coo_review.pending, mais mission.awaiting_coo_validation n'est pas retrouvé.",
          recommendation: "Vérifier l'écriture atomique des événements et l'état de la revue avant d'autoriser une décision."
        });
      }

      if (hasEvent("mission.evidence.reviewed") && !hasEvent("mission.deliverables.submitted")) {
        add({
          code: "REVIEW_EVENT_WITHOUT_DELIVERABLE_EVENT",
          severity: "medium",
          runId: run.id,
          missionId: mission.id,
          title: "Revue indépendante sans événement de soumission",
          details: "Un événement de revue existe sans événement mission.deliverables.submitted.",
          recommendation: "Réconcilier l'ordre de persistance et les preuves associées à la revue."
        });
      }

      if (mission.status === "failed" && !hasEvent("mission.failed")) {
        add({
          code: "MISSION_FAILED_WITHOUT_AUDIT_EVENT",
          severity: coverage.eventsTruncated ? "medium" : "high",
          runId: run.id,
          missionId: mission.id,
          title: "Mission en échec sans événement d'audit",
          details: "La mission est failed mais aucun événement mission.failed n'est retrouvé.",
          recommendation: "Vérifier la journalisation de l'échec et la reprise worker."
        });
      }
    }
  }

  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const finding of findings) counts[finding.severity]++;
  return {
    generatedAt: coverage.generatedAt ?? new Date().toISOString(),
    since: coverage.since ?? null,
    summary: {
      runCount: runs.length,
      linkedMissionCount: runMissionIds.size,
      linkedTaskCount: tasks.filter(t => Boolean(t.mission_id) && runMissionIds.has(t.mission_id as string)).length,
      findingCount: findings.length,
      severityCounts: counts
    },
    coverage: {
      partial: Boolean(coverage.runsTruncated || coverage.missionsTruncated || coverage.tasksTruncated || coverage.eventsTruncated || findingsTruncated),
      runsTruncated: Boolean(coverage.runsTruncated),
      missionsTruncated: Boolean(coverage.missionsTruncated),
      tasksTruncated: Boolean(coverage.tasksTruncated),
      eventsTruncated: Boolean(coverage.eventsTruncated),
      findingsTruncated
    },
    findings
  };
}
