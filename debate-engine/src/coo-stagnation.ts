export type CooStagnationMission = {
  id: string;
  title?: string;
  status: string;
  created_at?: string | null;
  updated_at?: string | null;
  started_at?: string | null;
  run_after?: string | null;
  lease_expires_at?: string | null;
  due_at?: string | null;
  progress_percent?: number | null;
  blocked_reason?: string | null;
};

export type CooStagnationTask = {
  id: string;
  title?: string;
  mission_id?: string | null;
  status: string;
  created_at?: string | null;
  updated_at?: string | null;
  due_at?: string | null;
  assigned_agent_id?: string | null;
  assigned_user_id?: string | null;
  progress_percent?: number | null;
  blocked_reason?: string | null;
};

export type CooStagnationFinding = {
  id: string;
  entityKind: "mission" | "task";
  status: string;
  severity: "warning" | "critical";
  reasonCode: "queued_not_claimed" | "planning_stalled" | "running_no_progress" | "lease_expired" | "assigned_not_started" | "task_no_progress";
  staleMinutes: number;
  thresholdMinutes: number;
  title: string;
  description: string;
  missionId?: string;
  taskId?: string;
};

export type CooStagnationOptions = {
  now?: number;
  queuedMissionMinutes?: number;
  planningMissionMinutes?: number;
  runningMissionMinutes?: number;
  expiredLeaseGraceMinutes?: number;
  assignedTaskMinutes?: number;
  inProgressTaskMinutes?: number;
};

const MINUTE = 60_000;
const TERMINAL_MISSION = new Set(["completed", "failed", "cancelled"]);
const TERMINAL_TASK = new Set(["done", "cancelled"]);
const threshold = (value: number | undefined, fallback: number) => Number.isFinite(value) && Number(value) > 0 ? Number(value) : fallback;
const timestamp = (value?: string | null) => typeof value === "string" ? Date.parse(value) : NaN;
const ageMinutes = (start: number, now: number) => Math.max(0, Math.floor((now - start) / MINUTE));
const isBlocked = (reason?: string | null) => Boolean(typeof reason === "string" && reason.trim());

/** Pure, deterministic stagnation classifier. It only diagnoses; it never mutates or retries work. */
export function detectCooStagnation(
  missions: readonly CooStagnationMission[],
  tasks: readonly CooStagnationTask[],
  options: CooStagnationOptions = {}
): { missionFindings: CooStagnationFinding[]; taskFindings: CooStagnationFinding[] } {
  const now = options.now ?? Date.now();
  if (!Number.isFinite(now)) throw new Error("Invalid stagnation evaluation timestamp.");
  const queuedLimit = threshold(options.queuedMissionMinutes, 15);
  const planningLimit = threshold(options.planningMissionMinutes, 30);
  const runningLimit = threshold(options.runningMissionMinutes, 45);
  const leaseGrace = threshold(options.expiredLeaseGraceMinutes, 10);
  const assignedLimit = threshold(options.assignedTaskMinutes, 45);
  const inProgressLimit = threshold(options.inProgressTaskMinutes, 60);
  const missionFindings: CooStagnationFinding[] = [];
  const taskFindings: CooStagnationFinding[] = [];

  for (const mission of missions) {
    if (!mission?.id || TERMINAL_MISSION.has(mission.status) || isBlocked(mission.blocked_reason) || mission.status === "paused" || mission.status === "waiting_approval") continue;
    if (mission.status === "queued") {
      const readyAt = timestamp(mission.run_after ?? mission.updated_at ?? mission.created_at);
      if (!Number.isFinite(readyAt) || readyAt > now) continue;
      const stale = ageMinutes(readyAt, now);
      if (stale < queuedLimit) continue;
      missionFindings.push({
        id: mission.id, entityKind: "mission", status: mission.status, severity: "warning", reasonCode: "queued_not_claimed",
        staleMinutes: stale, thresholdMinutes: queuedLimit, title: "Mission prête non prise en charge : " + (mission.title ?? mission.id),
        description: "La mission est éligible à l'exécution depuis " + stale + " minute(s), sans prise en charge. Vérifier le worker, les dépendances et la disponibilité de l'agent.", missionId: mission.id
      });
      continue;
    }
    if (mission.status === "planning") {
      const lastChange = timestamp(mission.updated_at ?? mission.created_at);
      if (!Number.isFinite(lastChange)) continue;
      const stale = ageMinutes(lastChange, now);
      if (stale < planningLimit) continue;
      missionFindings.push({
        id: mission.id, entityKind: "mission", status: mission.status, severity: "warning", reasonCode: "planning_stalled",
        staleMinutes: stale, thresholdMinutes: planningLimit, title: "Planification stagnante : " + (mission.title ?? mission.id),
        description: "La mission reste en planification sans changement depuis " + stale + " minute(s). Vérifier la génération du plan et les dépendances.", missionId: mission.id
      });
      continue;
    }
    if (mission.status === "running" && Number(mission.progress_percent ?? 0) < 100) {
      const leaseEnd = timestamp(mission.lease_expires_at);
      if (Number.isFinite(leaseEnd) && leaseEnd <= now) {
        const stale = ageMinutes(leaseEnd, now);
        if (stale >= leaseGrace) missionFindings.push({
          id: mission.id, entityKind: "mission", status: mission.status, severity: "critical", reasonCode: "lease_expired",
          staleMinutes: stale, thresholdMinutes: leaseGrace, title: "Lease de mission expiré : " + (mission.title ?? mission.id),
          description: "Le lease du worker est expiré depuis " + stale + " minute(s). Vérifier la reprise/reaper avant toute nouvelle exécution; ne pas redispatcher manuellement sans read-back idempotent.", missionId: mission.id
        });
        continue;
      }
      const startedAt = timestamp(mission.started_at);
      if (!Number.isFinite(startedAt)) continue;
      const stale = ageMinutes(startedAt, now);
      if (stale < runningLimit) continue;
      missionFindings.push({
        id: mission.id, entityKind: "mission", status: mission.status, severity: "warning", reasonCode: "running_no_progress",
        staleMinutes: stale, thresholdMinutes: runningLimit, title: "Mission en exécution prolongée : " + (mission.title ?? mission.id),
        description: "La mission est en exécution depuis " + stale + " minute(s), avec progression non terminale. La fraîcheur des jalons n'est pas démontrée par updated_at (renouvelé par le lease); vérifier les tâches et les événements avant toute relance.", missionId: mission.id
      });
    }
  }

  for (const task of tasks) {
    if (!task?.id || TERMINAL_TASK.has(task.status) || task.status === "blocked" || isBlocked(task.blocked_reason)) continue;
    if (task.status === "todo" && (task.assigned_agent_id || task.assigned_user_id)) {
      const assignedAt = timestamp(task.updated_at ?? task.created_at);
      if (!Number.isFinite(assignedAt)) continue;
      const stale = ageMinutes(assignedAt, now);
      if (stale < assignedLimit) continue;
      taskFindings.push({
        id: task.id, entityKind: "task", status: task.status, severity: "warning", reasonCode: "assigned_not_started",
        staleMinutes: stale, thresholdMinutes: assignedLimit, title: "Tâche affectée non démarrée : " + (task.title ?? task.id),
        description: "La tâche est affectée mais n'a pas été démarrée depuis " + stale + " minute(s). Vérifier la prise en charge par le responsable.", missionId: task.mission_id ?? undefined, taskId: task.id
      });
      continue;
    }
    if (task.status === "in_progress" && Number(task.progress_percent ?? 0) < 100) {
      const lastUpdate = timestamp(task.updated_at ?? task.created_at);
      if (!Number.isFinite(lastUpdate)) continue;
      const stale = ageMinutes(lastUpdate, now);
      if (stale < inProgressLimit) continue;
      const dueAt = timestamp(task.due_at);
      const overdue = Number.isFinite(dueAt) && dueAt < now;
      taskFindings.push({
        id: task.id, entityKind: "task", status: task.status, severity: overdue ? "critical" : "warning", reasonCode: "task_no_progress",
        staleMinutes: stale, thresholdMinutes: inProgressLimit, title: "Tâche sans progression : " + (task.title ?? task.id),
        description: "La tâche n'a pas progressé depuis " + stale + " minute(s). Vérifier le livrable, le responsable et le plan de rattrapage.", missionId: task.mission_id ?? undefined, taskId: task.id
      });
    }
  }
  missionFindings.sort((a, b) => a.id.localeCompare(b.id));
  taskFindings.sort((a, b) => a.id.localeCompare(b.id));
  return { missionFindings, taskFindings };
}
