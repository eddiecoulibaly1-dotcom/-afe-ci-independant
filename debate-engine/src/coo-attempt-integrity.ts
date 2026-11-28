export type CooAttemptSeverity = "high" | "medium";

export type CooAttemptEvent = {
  id?: string;
  mission_id?: string | null;
  event_type: string;
  created_at?: string | null;
  idempotency_key?: string | null;
  payload?: unknown;
};

export type CooAttemptCoverage = {
  eventsTruncated?: boolean;
};

export type CooAttemptFinding = {
  code: string;
  severity: CooAttemptSeverity;
  missionId?: string;
  eventId?: string;
  attemptNumber?: number;
  title: string;
  details: string;
  recommendation: string;
};

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function numericAttempt(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

const ATTEMPT_FIELDS = ["attemptNumber", "attempt_number", "attempt", "retryAttempt", "retry_attempt"] as const;
const NEXT_ATTEMPT_FIELDS = ["nextAttemptNumber", "next_attempt_number"] as const;

function explicitNumbers(payload: RecordValue, fields: readonly string[]) {
  const values: Array<{ field: string; value: unknown; number: number | null }> = [];
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      values.push({ field, value: payload[field], number: numericAttempt(payload[field]) });
    }
  }
  return values;
}

function attemptNumber(payload: RecordValue): number | undefined {
  const values = explicitNumbers(payload, ATTEMPT_FIELDS);
  const valid = values.find(v => v.number !== null)?.number;
  return valid === null || valid === undefined ? undefined : valid;
}

function eventKey(event: CooAttemptEvent, payload: RecordValue): string | undefined {
  const raw = event.idempotency_key ?? payload.idempotencyKey ?? payload.idempotency_key;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function severity(partial: boolean): CooAttemptSeverity {
  return partial ? "medium" : "high";
}

const RETRY_EVENT = "mission.retry_scheduled";
const FAILURE_EVENT = "mission.failed";
const ATTEMPT_TERMINAL_EVENTS = new Set([
  "mission.deliverables.submitted",
  "mission.evidence.reviewed",
  "mission.awaiting_coo_validation",
]);

export function buildCooAttemptIntegrityReport(input: {
  events: CooAttemptEvent[];
  expectedMissionId?: string;
  expectedRunId?: string;
  coverage?: CooAttemptCoverage;
}) {
  const partial = Boolean(input.coverage?.eventsTruncated);
  const findings: CooAttemptFinding[] = [];
  const add = (finding: CooAttemptFinding) => findings.push(finding);
  const keyedEvents = new Map<string, CooAttemptEvent[]>();
  const retryEvents: Array<{ event: CooAttemptEvent; payload: RecordValue; attempt?: number; nextAttempt?: number }> = [];
  const failureEvents: Array<{ event: CooAttemptEvent; payload: RecordValue; attempt?: number }> = [];

  for (const event of input.events) {
    const payload = isRecord(event.payload) ? event.payload : {};
    const missionId = event.mission_id ?? input.expectedMissionId;
    const current = explicitNumbers(payload, ATTEMPT_FIELDS);
    const next = explicitNumbers(payload, NEXT_ATTEMPT_FIELDS);
    const invalidCurrent = current.filter(v => v.number === null);
    const invalidNext = next.filter(v => v.number === null);
    const currentNumbers = current.map(v => v.number).filter((v): v is number => v !== null);
    const nextNumbers = next.map(v => v.number).filter((v): v is number => v !== null);
    const currentAttempt = currentNumbers[0];
    const nextAttempt = nextNumbers[0];

    if (invalidCurrent.length || invalidNext.length) {
      add({
        code: "COO_ATTEMPT_NUMBER_INVALID",
        severity: severity(partial),
        missionId,
        eventId: event.id,
        title: "Numéro de tentative invalide",
        details: "Un champ de tentative explicitement présent n'est pas un entier positif.",
        recommendation: "Normaliser les champs attemptNumber/nextAttemptNumber et ne pas déduire une tentative à partir d'une valeur invalide."
      });
    }
    if (new Set(currentNumbers).size > 1 || new Set(nextNumbers).size > 1) {
      add({
        code: "COO_ATTEMPT_NUMBER_CONFLICT",
        severity: severity(partial),
        missionId,
        eventId: event.id,
        title: "Champs de tentative contradictoires",
        details: "Plusieurs alias de tentative présents dans le payload contiennent des numéros différents.",
        recommendation: "Conserver un champ canonique attemptNumber et supprimer les alias contradictoires."
      });
    }

    if (input.expectedMissionId && typeof payload.missionId === "string" && payload.missionId !== input.expectedMissionId) {
      add({
        code: "COO_EVENT_MISSION_ID_MISMATCH",
        severity: "high",
        missionId: input.expectedMissionId,
        eventId: event.id,
        attemptNumber: currentAttempt,
        title: "Mission du payload différente de la mission de l'événement",
        details: "L'identifiant mission du payload ne correspond pas au périmètre attendu.",
        recommendation: "Vérifier le lien de l'événement et ne pas rattacher ce payload à la mission courante."
      });
    }
    if (input.expectedRunId) {
      const runIds = [payload.runId, payload.cooRunId, payload.run_id, payload.coo_run_id]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
      if (runIds.some(id => id !== input.expectedRunId)) {
        add({
          code: "COO_EVENT_RUN_ID_MISMATCH",
          severity: "high",
          missionId,
          eventId: event.id,
          attemptNumber: currentAttempt,
          title: "Run du payload incohérent",
          details: "Le payload référence un run différent de celui attendu.",
          recommendation: "Réconcilier les identifiants run/mission avant toute reprise ou clôture."
        });
      }
    }

    if (event.event_type === RETRY_EVENT) {
      if (current.length || next.length) {
        if (currentAttempt === undefined || nextAttempt === undefined) {
          add({
            code: "COO_RETRY_EVENT_ATTEMPT_METADATA_INCOMPLETE",
            severity: "medium",
            missionId,
            eventId: event.id,
            attemptNumber: currentAttempt,
            title: "Métadonnées de retry incomplètes",
            details: "Un retry avec des métadonnées partielles doit indiquer attemptNumber et nextAttemptNumber.",
            recommendation: "Persistir explicitement la tentative source et la tentative suivante."
          });
        } else if (nextAttempt !== currentAttempt + 1) {
          add({
            code: "COO_RETRY_SEQUENCE_GAP",
            severity: severity(partial),
            missionId,
            eventId: event.id,
            attemptNumber: currentAttempt,
            title: "Séquence de retry non contiguë",
            details: `Le retry annonce la tentative ${nextAttempt} après ${currentAttempt}; la tentative suivante attendue est ${currentAttempt + 1}.`,
            recommendation: "Vérifier la progression des tentatives et les événements intermédiaires avant de reprendre."
          });
        }
      }
      retryEvents.push({ event, payload, attempt: currentAttempt, nextAttempt });
    }
    if (event.event_type === FAILURE_EVENT) {
      failureEvents.push({ event, payload, attempt: currentAttempt });
    }

    const key = eventKey(event, payload);
    if (key) {
      const group = keyedEvents.get(key) ?? [];
      group.push(event);
      keyedEvents.set(key, group);
    }
  }

  for (const [key, group] of keyedEvents) {
    if (group.length < 2) continue;
    const missionIds = new Set(group.map(e => e.mission_id ?? input.expectedMissionId ?? "").filter(Boolean));
    const eventTypes = new Set(group.map(e => e.event_type));
    add({
      code: eventTypes.size > 1 ? "COO_EVENT_IDEMPOTENCY_KEY_COLLISION" : "COO_DUPLICATE_EVENT_IDEMPOTENCY_KEY",
      severity: "high",
      missionId: missionIds.size === 1 ? [...missionIds][0] : input.expectedMissionId,
      eventId: group[0].id,
      title: eventTypes.size > 1 ? "Collision de clé d'idempotence" : "Événement dupliqué avec la même clé d'idempotence",
      details: `La clé d'idempotence “${key}” apparaît ${group.length} fois sur ${eventTypes.size} type(s) d'événement.`,
      recommendation: "Vérifier la clé déterministe et l'unicité workspace-scoped; ne supprimer aucune preuve avant réconciliation."
    });
  }

  const latestNextAttemptByMission = new Map<string, number>();
  for (const retry of retryEvents) {
    const missionId = retry.event.mission_id ?? input.expectedMissionId;
    if (!missionId || retry.nextAttempt === undefined) continue;
    const previous = latestNextAttemptByMission.get(missionId) ?? 0;
    latestNextAttemptByMission.set(missionId, Math.max(previous, retry.nextAttempt));
  }
  for (const event of input.events) {
    if (!ATTEMPT_TERMINAL_EVENTS.has(event.event_type)) continue;
    const missionId = event.mission_id ?? input.expectedMissionId;
    if (!missionId) continue;
    const latestNextAttempt = latestNextAttemptByMission.get(missionId);
    if (latestNextAttempt === undefined) continue;
    const payload = isRecord(event.payload) ? event.payload : {};
    const currentAttempt = attemptNumber(payload);
    if (currentAttempt !== undefined && currentAttempt < latestNextAttempt) {
      add({
        code: "COO_STALE_ATTEMPT_EVIDENCE",
        severity: severity(partial),
        missionId,
        eventId: event.id,
        attemptNumber: currentAttempt,
        title: "Preuve terminale issue d'une tentative antérieure",
        details: `L'événement terminal appartient à la tentative ${currentAttempt}, alors qu'une reprise vers la tentative ${latestNextAttempt} a été enregistrée.`,
        recommendation: "Comparer les preuves des tentatives; ne pas considérer l'ancien livrable comme résultat de la tentative reprise."
      });
    }
  }

  for (const failure of failureEvents) {
    if (failure.payload.retryScheduled !== true && failure.payload.retry_scheduled !== true) continue;
    const matchedRetry = retryEvents.some(retry =>
      retry.event.mission_id === failure.event.mission_id &&
      (failure.attempt === undefined || retry.attempt === failure.attempt)
    );
    if (!matchedRetry) {
      add({
        code: "COO_FAILURE_RETRY_AUDIT_GAP",
        severity: severity(partial),
        missionId: failure.event.mission_id ?? input.expectedMissionId,
        eventId: failure.event.id,
        attemptNumber: failure.attempt,
        title: "Retry annoncé sans événement de planification correspondant",
        details: "L'événement failure indique retryScheduled=true, mais aucun mission.retry_scheduled correspondant n'a été retrouvé.",
        recommendation: "Réconcilier le journal de retry; si la couverture est partielle, confirmer l'événement manquant avant toute action."
      });
    }
  }

  return {
    summary: { findingCount: findings.length },
    coverage: { partial },
    findings
  };
}
