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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSubstantiveText(value: unknown, minimum: number): value is string {
  if (typeof value !== "string") return false;
  const text = value.trim();
  return text.length >= minimum && !/^(fait|terminé|ok|done|aucun|n\\/a|na)$/i.test(text);
}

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

  for (const task of tasks) {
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
      const linkedTasks = tasksByMission.get(mission.id) ?? [];
      const expectedTasks = dispatchByMission.get(mission.id) ?? (Array.isArray(mission.input_context?.cooTasks) ? (mission.input_context!.cooTasks as unknown[]).length : null);
      const missionEvents = eventsByMission.get(mission.id) ?? [];
      const hasEvent = (type: string) => missionEvents.some(e => e.event_type === type);
      const submissionEvent = missionEvents.find(e => e.event_type === "mission.deliverables.submitted");
      const reviewEvent = missionEvents.find(e => e.event_type === "mission.evidence.reviewed");
      const eventContentSeverity = coverage.eventsTruncated ? "medium" : "high";

      if (submissionEvent) {
        const payload = submissionEvent.payload;
        const summaryValid = isSubstantiveText(payload?.summary, 20);
        const analysisValid = isSubstantiveText(payload?.analysis, 40);
        const deliverables = Array.isArray(payload?.deliverables) ? payload.deliverables : [];
        const deliverablesValid = deliverables.length > 0 && deliverables.every(item => isSubstantiveText(item, 20));
        if (!summaryValid || !analysisValid || !deliverablesValid) {
          add({
            code: "MISSION_SUBMISSION_EVENT_CONTENT_INCOMPLETE",
            severity: eventContentSeverity,
            runId: run.id,
            missionId: mission.id,
            title: "Contenu de soumission insuffisant ou non substantiel",
            details: "L'événement de soumission doit contenir une synthèse (20 caractères minimum), une analyse (40 caractères minimum) et au moins un livrable substantiel (20 caractères minimum chacun).",
            recommendation: "Vérifier le contenu réel du payload de soumission; ne pas accepter un simple statut comme preuve."
          });
        }

        if (linkedTasks.length > 0) {
          const taskDeliverables = Array.isArray(payload?.taskDeliverables) ? payload.taskDeliverables.filter(isRecord) : [];
          const taskEvidenceIds = taskDeliverables.map(item => typeof item.taskId === "string" ? item.taskId : "");
          const expectedTaskIds = linkedTasks.map(task => task.id);
          const duplicateOrBlankIds = taskEvidenceIds.some(id => !id) || new Set(taskEvidenceIds).size !== taskEvidenceIds.length;
          const missingTaskIds = expectedTaskIds.filter(id => !taskEvidenceIds.includes(id));
          const unexpectedTaskIds = taskEvidenceIds.filter(id => !expectedTaskIds.includes(id));
          const invalidCompletedTaskEvidence = taskDeliverables.some(item =>
            item.status === "done" && !isSubstantiveText(item.deliverable, 20)
          );
          if (duplicateOrBlankIds || missingTaskIds.length > 0 || unexpectedTaskIds.length > 0 || invalidCompletedTaskEvidence) {
            add({
              code: "MISSION_SUBMISSION_TASK_EVIDENCE_COVERAGE_GAP",
              severity: eventContentSeverity,
              runId: run.id,
              missionId: mission.id,
              title: "Preuves de tâches du payload de soumission incohérentes",
              details: duplicateOrBlankIds ? "Les taskId du payload sont vides ou dupliqués." : missingTaskIds.length > 0 ? "Le payload de soumission ne couvre pas toutes les tâches persistées." : unexpectedTaskIds.length > 0 ? "Le payload référence des tâches non persistées." : "Une tâche déclarée done n'a pas de livrable substantiel.",
              recommendation: "Rapprocher les taskDeliverables avec les tâches persistées; une tâche done doit fournir une preuve concrète."
            });
          }
        }
      }

      if (reviewEvent) {
        const payload = reviewEvent.payload;
        const validVerdict = ["accepted", "rejected", "revision_required"].includes(String(payload?.verdict ?? ""));
        if (!validVerdict) {
          add({
            code: "MISSION_REVIEW_EVENT_INVALID_VERDICT",
            severity: eventContentSeverity,
            runId: run.id,
            missionId: mission.id,
            title: "Verdict de revue indépendant absent ou invalide",
            details: "Le payload de revue doit porter un verdict accepted, rejected ou revision_required.",
            recommendation: "Vérifier la revue indépendante persistée et son payload avant toute décision COO."
          });
        }
        const semanticReview = isRecord(payload?.semanticReview) ? payload.semanticReview : null;
        const deterministicGate = isRecord(payload?.deterministicGate) ? payload.deterministicGate : null;
        const reviewerId = [payload?.reviewerAgentId, semanticReview?.reviewerId, deterministicGate?.reviewerAgentId]
          .some(value => typeof value === "string" && value.trim().length > 0);
        if (!reviewerId) {
          add({
            code: "MISSION_REVIEW_EVENT_REVIEWER_IDENTITY_MISSING",
            severity: eventContentSeverity,
            runId: run.id,
            missionId: mission.id,
            title: "Identité du reviewer absente",
            details: "Le payload ne contient aucune identité exploitable du reviewer indépendant.",
            recommendation: "Vérifier reviewerAgentId ou semanticReview.reviewerId et conserver l'identité de la revue."
          });
        }
        if (payload?.closureEligible === true) {
          add({
            code: "MISSION_REVIEW_EVENT_CLOSURE_ELIGIBLE",
            severity: "high",
            runId: run.id,
            missionId: mission.id,
            title: "Revue indépendante autorisée à clôturer la mission",
            details: "La revue doit rester consultative et closureEligible doit être false.",
            recommendation: "Corriger le payload de revue : seul le COO habilité peut décider de la clôture."
          });
        } else if (payload?.closureEligible !== false) {
          add({
            code: "MISSION_REVIEW_EVENT_CLOSURE_FLAG_INVALID",
            severity: "medium",
            runId: run.id,
            missionId: mission.id,
            title: "Flag closureEligible absent ou invalide",
            details: "Le payload de revue doit explicitement déclarer closureEligible=false.",
            recommendation: "Persistir explicitement le caractère non clôturant de la revue indépendante."
          });
        }
        if (typeof payload?.missionId === "string" && payload.missionId !== mission.id) {
          add({
            code: "MISSION_REVIEW_EVENT_MISSION_ID_MISMATCH",
            severity: "high",
            runId: run.id,
            missionId: mission.id,
            title: "Identifiant mission incohérent dans la revue",
            details: "Le missionId du payload ne correspond pas au mission_id de l'événement.",
            recommendation: "Vérifier le lien mission/revue et ne pas rattacher une décision à une autre mission."
          });
        }
        if (!isSubstantiveText(payload?.reviewerType, 3) || !isSubstantiveText(payload?.semanticReviewerType, 3)) {
          add({
            code: "MISSION_REVIEW_EVENT_REVIEWER_METADATA_INCOMPLETE",
            severity: eventContentSeverity,
            runId: run.id,
            missionId: mission.id,
            title: "Métadonnées de revue indépendante incomplètes",
            details: "Le payload doit distinguer le reviewer déterministe et le reviewer sémantique.",
            recommendation: "Conserver reviewerType et semanticReviewerType afin de rendre la provenance de la revue explicite."
          });
        }
      }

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
