export type CooStagnationMission = {
  id: string;
  title?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  blocked_reason?: string | null;
  department_name?: string | null;
  agent_name?: string | null;
  agent_id?: string | null;
  due_at?: string | null;
};
export type CooStagnationTask = {
  id: string;
  mission_id?: string | null;
  title?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  blocked_reason?: string | null;
  assigned_agent_id?: string | null;
  assigned_user_id?: string | null;
  assigned_agent_name?: string | null;
  department_name?: string | null;
};
export type CooStagnationEvent = {
  mission_id?: string | null;
  event_type?: string | null;
  created_at?: string | null;
  payload?: Record<string, unknown> | null;
};
export type CooStagnationFinding = {
  key: string;
  type: "mission_stagnation" | "task_stagnation" | "mission_stagnation_data_quality" | "task_stagnation_data_quality";
  severity: "warning";
  missionId?: string;
  taskId?: string;
  title: string;
  description: string;
  lastActivityAt?: string;
  elapsedMinutes?: number;
  thresholdMinutes?: number;
  state: string;
};
export type CooStagnationPolicy = {
  runningMissionMinutes: number;
  queuedMissionMinutes: number;
  inProgressTaskMinutes: number;
  assignedTodoTaskMinutes: number;
  blockedTaskMinutes: number;
};
export const DEFAULT_COO_STAGNATION_POLICY: Readonly<CooStagnationPolicy> = Object.freeze({
  runningMissionMinutes: 60,
  queuedMissionMinutes: 120,
  inProgressTaskMinutes: 60,
  assignedTodoTaskMinutes: 120,
  blockedTaskMinutes: 240
});
function validTime(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function latestActivity(values: unknown[]): number | null {
  const parsed = values.map(validTime).filter((x): x is number => x !== null);
  return parsed.length ? Math.max(...parsed) : null;
}
function fmtDuration(minutes: number): string {
  if (minutes < 60) return Math.round(minutes) + " min";
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return hours + " h" + (mins ? " " + mins + " min" : "");
}
function eventTaskId(event: CooStagnationEvent): string | null {
  const value = event.payload?.taskId ?? event.payload?.task_id;
  return typeof value === "string" && value.trim() ? value : null;
}
function eventsForMission(missionId: string, events: CooStagnationEvent[]): CooStagnationEvent[] {
  return events.filter(event => event.mission_id === missionId);
}
function eventsForTask(task: CooStagnationTask, events: CooStagnationEvent[]): CooStagnationEvent[] {
  return events.filter(event => event.mission_id === task.mission_id && eventTaskId(event) === task.id);
}
function missionEligible(status: string): { threshold: number; state: string } | null {
  if (status === "running") return { threshold: DEFAULT_COO_STAGNATION_POLICY.runningMissionMinutes, state: status };
  if (status === "queued" || status === "planning") return { threshold: DEFAULT_COO_STAGNATION_POLICY.queuedMissionMinutes, state: status };
  // paused/waiting_approval and terminal states are intentionally excluded.
  return null;
}
function taskEligible(task: CooStagnationTask): { threshold: number; state: string } | null {
  // unassigned todo task records are excluded from pickup-stagnation alerts.
  if (task.status === "in_progress") return { threshold: DEFAULT_COO_STAGNATION_POLICY.inProgressTaskMinutes, state: task.status };
  if (task.status === "todo" && (task.assigned_agent_id || task.assigned_user_id)) return { threshold: DEFAULT_COO_STAGNATION_POLICY.assignedTodoTaskMinutes, state: task.status };
  if (task.status === "blocked") return { threshold: DEFAULT_COO_STAGNATION_POLICY.blockedTaskMinutes, state: task.status };
  return null;
}
export function detectCooStagnation(
  missions: CooStagnationMission[],
  tasks: CooStagnationTask[],
  events: CooStagnationEvent[] = [],
  now = Date.now()
): CooStagnationFinding[] {
  const findings: CooStagnationFinding[] = [];
  const taskByMission = new Map<string, CooStagnationTask[]>();
  for (const task of tasks) {
    if (!task.mission_id) continue;
    const linked = taskByMission.get(task.mission_id) ?? [];
    linked.push(task);
    taskByMission.set(task.mission_id, linked);
  }
  for (const mission of missions) {
    const eligible = missionEligible(String(mission.status ?? ""));
    if (!eligible) continue;
    const linkedTasks = taskByMission.get(mission.id) ?? [];
    const activityValues: unknown[] = [mission.updated_at, mission.created_at];
    activityValues.push(...eventsForMission(mission.id, events).map(event => event.created_at));
    for (const task of linkedTasks) {
      activityValues.push(task.updated_at, task.created_at);
      activityValues.push(...eventsForTask(task, events).map(event => event.created_at));
    }
    const latest = latestActivity(activityValues);
    const prefix = "mission-stagnation:";
    if (latest === null) {
      findings.push({
        key: prefix + "timestamp-invalid:" + mission.id,
        type: "mission_stagnation_data_quality", severity: "warning", missionId: mission.id,
        title: "Horodatage d’activité manquant : " + (mission.title ?? mission.id),
        description: "La mission " + mission.id + " est en état " + eligible.state + ", mais aucune date d’activité valide n’est disponible. Le COO ne calcule pas d’âge fictif; renseigner ou corriger created_at/updated_at et la trace d’événements.",
        state: eligible.state
      });
      continue;
    }
    const elapsed = Math.max(0, Math.floor((now - latest) / 60000));
    if (elapsed < eligible.threshold) continue;
    const lastActivityAt = new Date(latest).toISOString();
    findings.push({
      key: prefix + mission.id, type: "mission_stagnation", severity: "warning", missionId: mission.id,
      title: "Mission sans progression : " + (mission.title ?? mission.id),
      description: "État " + eligible.state + "; dernière activité " + lastActivityAt + "; " + fmtDuration(elapsed) + " sans activité, seuil " + fmtDuration(eligible.threshold) + ". Responsable : " + (mission.agent_name ?? mission.agent_id ?? "non attribué") + ". Action recommandée : vérifier le worker/lease, l’assignation, les tâches et les dépendances; enregistrer un plan de reprise.",
      lastActivityAt, elapsedMinutes: elapsed, thresholdMinutes: eligible.threshold, state: eligible.state
    });
  }
  for (const task of tasks) {
    const eligible = taskEligible(task);
    if (!eligible) continue;
    const taskEvents = eventsForTask(task, events);
    const latest = latestActivity([task.updated_at, task.created_at, ...taskEvents.map(event => event.created_at)]);
    const prefix = "task-stagnation:";
    if (latest === null) {
      findings.push({
        key: prefix + "timestamp-invalid:" + task.id,
        type: "task_stagnation_data_quality", severity: "warning", missionId: task.mission_id ?? undefined, taskId: task.id,
        title: "Horodatage d’activité manquant : " + (task.title ?? task.id),
        description: "La tâche " + task.id + " est en état " + eligible.state + ", mais aucune date d’activité valide n’est disponible. Renseigner/corriger created_at ou updated_at; l’âge n’est pas inventé.",
        state: eligible.state
      });
      continue;
    }
    const elapsed = Math.max(0, Math.floor((now - latest) / 60000));
    if (elapsed < eligible.threshold) continue;
    const lastActivityAt = new Date(latest).toISOString();
    findings.push({
      key: prefix + task.id, type: "task_stagnation", severity: "warning", missionId: task.mission_id ?? undefined, taskId: task.id,
      title: "Tâche sans progression : " + (task.title ?? task.id),
      description: "État " + eligible.state + "; dernière activité " + lastActivityAt + "; " + fmtDuration(elapsed) + " sans activité, seuil " + fmtDuration(eligible.threshold) + ". Affectation : " + (task.assigned_agent_name ?? task.assigned_agent_id ?? task.assigned_user_id ?? "non attribuée") + ". Action recommandée : confirmer la prise en charge, lever/qualifier le blocage ou demander un plan de reprise.",
      lastActivityAt, elapsedMinutes: elapsed, thresholdMinutes: eligible.threshold, state: eligible.state
    });
  }
  return findings;
}
