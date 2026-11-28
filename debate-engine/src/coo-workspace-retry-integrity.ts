export type CooWorkspaceRetrySeverity = "high" | "medium";

export type CooWorkspaceRetryEvent = {
  id?: string;
  mission_id?: string | null;
  event_type: string;
  created_at?: string | null;
  idempotency_key?: string | null;
  payload?: unknown;
};

export type CooWorkspaceRetryFinding = {
  code: string;
  severity: CooWorkspaceRetrySeverity;
  missionIds: string[];
  eventIds: string[];
  title: string;
  details: string;
  recommendation: string;
};

type RecordValue = Record<string, unknown>;

const RETRY_EVENT = "mission.retry_scheduled";
const TERMINAL_EVENTS = new Set([
  "mission.deliverables.submitted",
  "mission.evidence.reviewed",
  "mission.awaiting_coo_validation",
]);
const ATTEMPT_FIELDS = ["attemptNumber", "attempt_number", "attempt", "retryAttempt", "retry_attempt"] as const;
const NEXT_ATTEMPT_FIELDS = ["nextAttemptNumber", "next_attempt_number"] as const;

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function positiveAttempt(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : undefined;
}

function readAttempt(payload: RecordValue, fields: readonly string[]) {
  const present = fields.some(field => Object.prototype.hasOwnProperty.call(payload, field));
  const values = fields.map(field => payload[field]).filter(value => value !== undefined);
  const attempt = values.map(positiveAttempt).find(value => value !== undefined);
  return { present, attempt };
}

function readIdempotencyKey(event: CooWorkspaceRetryEvent, payload: RecordValue): string | undefined {
  const raw = event.idempotency_key ?? payload.idempotencyKey ?? payload.idempotency_key;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function eventTime(event: CooWorkspaceRetryEvent): number | undefined {
  if (typeof event.created_at !== "string") return undefined;
  const parsed = Date.parse(event.created_at);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function severity(partial: boolean): CooWorkspaceRetrySeverity {
  return partial ? "medium" : "high";
}

export function buildCooWorkspaceRetryIntegrityReport(input: {
  events: CooWorkspaceRetryEvent[];
  coverage?: { eventsTruncated?: boolean };
}) {
  const partial = Boolean(input.coverage?.eventsTruncated);
  const findings: CooWorkspaceRetryFinding[] = [];
  const add = (finding: CooWorkspaceRetryFinding) => findings.push(finding);

  // Workspace-scoped idempotency: the per-mission E13.7 audit cannot see cross-mission key reuse.
  const eventsByKey = new Map<string, CooWorkspaceRetryEvent[]>();
  const retriesByMissionAttempt = new Map<string, CooWorkspaceRetryEvent[]>();
  const retriesByMission = new Map<string, CooWorkspaceRetryEvent[]>();

  for (const event of input.events) {
    const payload = isRecord(event.payload) ? event.payload : {};
    const missionId = typeof event.mission_id === "string" && event.mission_id.trim() ? event.mission_id.trim() : undefined;
    const key = readIdempotencyKey(event, payload);
    if (key && missionId) {
      const group = eventsByKey.get(key) ?? [];
      group.push(event);
      eventsByKey.set(key, group);
    }

    if (event.event_type !== RETRY_EVENT || !missionId) continue;
    const current = readAttempt(payload, ATTEMPT_FIELDS);
    const next = readAttempt(payload, NEXT_ATTEMPT_FIELDS);
    if (!current.present && !next.present) {
      add({
        code: "COO_RETRY_EVENT_ATTEMPT_METADATA_MISSING",
        severity: "medium",
        missionIds: [missionId],
        eventIds: event.id ? [event.id] : [],
        title: "Événement de retry sans métadonnées de tentative",
        details: "L'événement mission.retry_scheduled ne contient ni tentative source ni tentative suivante. Le contrôle E13.7 ne peut pas établir la séquence.",
        recommendation: "Persistir attemptNumber et nextAttemptNumber explicitement; ne pas inférer la séquence à partir de l'ordre de réception."
      });
    }

    const missionRetries = retriesByMission.get(missionId) ?? [];
    missionRetries.push(event);
    retriesByMission.set(missionId, missionRetries);

    if (current.attempt !== undefined) {
      const groupKey = `${missionId}\u0000${current.attempt}`;
      const group = retriesByMissionAttempt.get(groupKey) ?? [];
      group.push(event);
      retriesByMissionAttempt.set(groupKey, group);
    }
  }

  for (const [key, group] of eventsByKey) {
    const missionIds = [...new Set(group.map(event => event.mission_id).filter((id): id is string => typeof id === "string" && id.trim().length > 0))].sort();
    if (missionIds.length < 2) continue;
    const eventTypes = [...new Set(group.map(event => event.event_type))].sort();
    add({
      code: "COO_WORKSPACE_IDEMPOTENCY_KEY_CROSS_MISSION_COLLISION",
      severity: severity(partial),
      missionIds,
      eventIds: group.map(event => event.id).filter((id): id is string => typeof id === "string"),
      title: "Collision de clé d'idempotence entre missions",
      details: `La clé “${key}” est réutilisée par ${missionIds.length} missions et ${eventTypes.length} type(s) d'événement.`,
      recommendation: "Vérifier la génération de clés idempotentes et leur portée workspace; ne supprimer ou fusionner aucune preuve automatiquement."
    });
  }

  for (const [groupKey, group] of retriesByMissionAttempt) {
    if (group.length < 2) continue;
    const [missionId, attemptRaw] = groupKey.split("\u0000");
    const attemptNumber = Number(attemptRaw);
    const keys = group.map(event => {
      const payload = isRecord(event.payload) ? event.payload : {};
      return readIdempotencyKey(event, payload);
    });
    // Identical keys are already reported by E13.7; this finding targets distinct concurrent schedules.
    if (keys.every(key => key !== undefined) && new Set(keys).size < keys.length) continue;
    const nextAttempts = group.map(event => {
      const payload = isRecord(event.payload) ? event.payload : {};
      return readAttempt(payload, NEXT_ATTEMPT_FIELDS).attempt;
    });
    add({
      code: "COO_RETRY_DUPLICATE_SCHEDULE_FOR_ATTEMPT",
      severity: severity(partial),
      missionIds: [missionId],
      eventIds: group.map(event => event.id).filter((id): id is string => typeof id === "string"),
      title: "Plusieurs retries planifiés pour la même tentative source",
      details: `La tentative ${attemptNumber} possède ${group.length} événements de planification de retry; prochaines tentatives annoncées : ${nextAttempts.map(value => value ?? "inconnue").join(", ")}.`,
      recommendation: "Vérifier le fencing et l'idempotence de la réservation de retry; aucune reprise automatique ne doit être déclenchée sur cette anomalie."
    });
  }

  for (const [missionId, retryEvents] of retriesByMission) {
    const timedRetries = retryEvents.map(event => ({ event, time: eventTime(event) })).filter(item => item.time !== undefined);
    if (!timedRetries.length) continue;
    const latestRetryTime = Math.max(...timedRetries.map(item => item.time as number));
    for (const event of input.events) {
      if (event.mission_id !== missionId || !TERMINAL_EVENTS.has(event.event_type)) continue;
      const terminalTime = eventTime(event);
      if (terminalTime === undefined || terminalTime < latestRetryTime) continue;
      const payload = isRecord(event.payload) ? event.payload : {};
      const current = readAttempt(payload, ATTEMPT_FIELDS);
      if (current.present) continue;
      add({
        code: "COO_TERMINAL_EVIDENCE_ATTEMPT_METADATA_MISSING_AFTER_RETRY",
        severity: "medium",
        missionIds: [missionId],
        eventIds: event.id ? [event.id] : [],
        title: "Preuve terminale sans tentative après un retry",
        details: "Une soumission, revue ou validation COO postérieure à la planification d'un retry ne précise pas la tentative dont elle provient.",
        recommendation: "Ajouter attemptNumber aux preuves terminales ou vérifier manuellement leur provenance avant validation COO."
      });
    }
  }

  return {
    summary: { findingCount: findings.length },
    coverage: { partial },
    findings
  };
}
