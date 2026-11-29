export type CooRecoveryStateSeverity = "high" | "medium";

export type CooRecoveryStateMission = {
  id: string;
  status: string;
  attempt_count?: unknown;
  max_attempts?: unknown;
  lease_token?: unknown;
  lease_expires_at?: string | null;
  run_after?: string | null;
};

export type CooRecoveryStateEvent = {
  id?: string;
  mission_id?: string | null;
  event_type: string;
  created_at?: string | null;
  payload?: unknown;
};

export type CooRecoveryStateFinding = {
  code: string;
  severity: CooRecoveryStateSeverity;
  missionIds: string[];
  eventIds: string[];
  title: string;
  details: string;
  recommendation: string;
};

type RecordValue = Record<string, unknown>;
const REAPER_EVENTS = new Set(["mission.lease_expired_retry_scheduled", "mission.lease_expired_failed"]);
const DISPOSITION_EVENTS = new Set(["mission.retry_scheduled", "mission.failed"]);
const PROGRESS_EVENTS = new Set(["mission.deliverables.submitted", "mission.evidence.reviewed", "mission.awaiting_coo_validation"]);

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeInteger(value: unknown, min = 0): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min ? parsed : undefined;
}
function readAttempt(payload: RecordValue): number | undefined {
  return safeInteger(payload.attempt ?? payload.attemptNumber ?? payload.attempt_number, 1);
}
function readMaxAttempts(payload: RecordValue): number | undefined {
  return safeInteger(payload.maxAttempts ?? payload.max_attempts, 1);
}
function eventTime(event: CooRecoveryStateEvent): number | undefined {
  if (typeof event.created_at !== "string") return undefined;
  const value = Date.parse(event.created_at);
  return Number.isFinite(value) ? value : undefined;
}
function parseTime(value: unknown): number | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
function partialCoverage(input: { eventsTruncated?: boolean; missionsTruncated?: boolean }): boolean {
  return Boolean(input.eventsTruncated || input.missionsTruncated);
}
function severity(partial: boolean): CooRecoveryStateSeverity {
  return partial ? "medium" : "high";
}
function hasLeaseToken(mission: CooRecoveryStateMission): boolean {
  return typeof mission.lease_token === "string" && mission.lease_token.trim().length > 0;
}

export function buildCooRecoveryStateIntegrityReport(input: {
  missions: CooRecoveryStateMission[];
  events: CooRecoveryStateEvent[];
  coverage?: { eventsTruncated?: boolean; missionsTruncated?: boolean; generatedAt?: string };
}) {
  const coverage = input.coverage ?? {};
  const partial = partialCoverage(coverage);
  const generatedAt = parseTime(coverage.generatedAt);
  const findings: CooRecoveryStateFinding[] = [];
  const add = (finding: CooRecoveryStateFinding) => findings.push(finding);
  const eventsByMission = new Map<string, CooRecoveryStateEvent[]>();
  for (const event of input.events) {
    if (!event.mission_id) continue;
    const list = eventsByMission.get(event.mission_id) ?? [];
    list.push(event);
    eventsByMission.set(event.mission_id, list);
  }

  for (const mission of input.missions) {
    const id = mission.id;
    const status = String(mission.status ?? "").toLowerCase();
    const attemptCount = safeInteger(mission.attempt_count);
    const maxAttempts = safeInteger(mission.max_attempts, 1);
    const tokenPresent = hasLeaseToken(mission);
    const expiry = parseTime(mission.lease_expires_at);

    if (mission.attempt_count !== undefined && attemptCount === undefined) {
      add({ code: "COO_RECOVERY_MISSION_ATTEMPT_COUNT_INVALID", severity: severity(partial), missionIds: [id], eventIds: [], title: "Compteur de tentative mission invalide", details: "Le compteur de tentatives persisté n'est pas un entier sûr positif ou nul.", recommendation: "Vérifier le compteur avant toute récupération automatique; ne pas le corriger par inférence." });
    }
    if (mission.max_attempts !== undefined && maxAttempts === undefined) {
      add({ code: "COO_RECOVERY_MISSION_MAX_ATTEMPTS_INVALID", severity: severity(partial), missionIds: [id], eventIds: [], title: "Limite de tentatives mission invalide", details: "La limite persistée de tentatives n'est pas un entier sûr strictement positif.", recommendation: "Vérifier la politique de retry persistée avant de relancer la mission." });
    }
    if (status === "running") {
      if (!tokenPresent) add({ code: "COO_RUNNING_LEASE_TOKEN_MISSING", severity: severity(partial), missionIds: [id], eventIds: [], title: "Mission running sans lease token", details: "La mission est running mais aucun lease token n'est présent dans l'état courant.", recommendation: "Vérifier le worker et la récupération des leases expirées; ne pas déclencher une exécution concurrente." });
      if (mission.lease_expires_at == null || expiry === undefined) add({ code: "COO_RUNNING_LEASE_EXPIRY_INVALID", severity: severity(partial), missionIds: [id], eventIds: [], title: "Mission running sans expiration de lease valide", details: "La mission running ne possède pas d'expiration de lease lisible.", recommendation: "Vérifier la transaction de claim/renewal et laisser le reaper récupérer seulement selon sa règle atomique." });
      else if (generatedAt !== undefined && expiry <= generatedAt) add({ code: "COO_RUNNING_LEASE_EXPIRED", severity: "medium", missionIds: [id], eventIds: [], title: "Mission running avec lease expirée", details: "L'expiration persistée est antérieure à l'heure de génération du rapport; la récupération peut être en attente.", recommendation: "Vérifier le heartbeat et l'exécution du reaper; éviter une double reprise manuelle." });
    } else if (tokenPresent || mission.lease_expires_at != null) {
      add({ code: "COO_NON_RUNNING_LEASE_RESIDUAL", severity: severity(partial), missionIds: [id], eventIds: [], title: "Lease résiduelle sur une mission non running", details: "Un lease token ou une expiration est encore présent alors que le statut mission n'est pas running. La valeur du token n'est jamais exposée.", recommendation: "Vérifier que les transitions vers queued, paused, completed ou failed libèrent la lease atomiquement." });
    }
    if (status === "queued" && attemptCount !== undefined && maxAttempts !== undefined && attemptCount >= maxAttempts) {
      add({ code: "COO_QUEUED_MISSION_AT_ATTEMPT_LIMIT", severity: severity(partial), missionIds: [id], eventIds: [], title: "Mission queued au plafond de tentatives", details: `Le compteur (${attemptCount}) atteint ou dépasse la limite (${maxAttempts}) alors que le statut reste queued.`, recommendation: "Vérifier la transition terminale du reaper/worker; une mission au plafond ne doit pas être redispatchée." });
    }

    const missionEvents = (eventsByMission.get(id) ?? []).filter(event => eventTime(event) !== undefined).sort((a, b) => (eventTime(a) as number) - (eventTime(b) as number));
    const reaperEvents = missionEvents.filter(event => REAPER_EVENTS.has(event.event_type));
    const byAttempt = new Map<number, CooRecoveryStateEvent[]>();
    for (const event of reaperEvents) {
      const payload = isRecord(event.payload) ? event.payload : {};
      const attempt = readAttempt(payload);
      const max = readMaxAttempts(payload);
      const recoveredStatus = payload.recoveredStatus;
      const expectedStatus = attempt !== undefined && max !== undefined ? (attempt >= max ? "failed" : "queued") : undefined;
      if (attempt === undefined || max === undefined || (recoveredStatus !== "queued" && recoveredStatus !== "failed")) {
        add({ code: "COO_RECOVERY_EVENT_METADATA_INVALID", severity: severity(partial), missionIds: [id], eventIds: event.id ? [event.id] : [], title: "Métadonnées de récupération invalides", details: "L'événement de reaper ne fournit pas un compteur, une limite et un recoveredStatus valides.", recommendation: "Vérifier le payload de l'événement de reaper; ne pas reconstituer les métadonnées manquantes." });
      } else {
        if (recoveredStatus !== expectedStatus || event.event_type !== (expectedStatus === "failed" ? "mission.lease_expired_failed" : "mission.lease_expired_retry_scheduled")) {
          add({ code: "COO_RECOVERY_EVENT_DISPOSITION_INCONSISTENT", severity: severity(partial), missionIds: [id], eventIds: event.id ? [event.id] : [], title: "Disposition du reaper incohérente avec le plafond", details: `L'événement indique ${recoveredStatus}/${event.event_type}, alors que attempt ${attempt} sur ${max} implique ${expectedStatus}.`, recommendation: "Vérifier la logique SQL de récupération et la cohérence des tentatives avant une reprise." });
        }
        const group = byAttempt.get(attempt) ?? [];
        group.push(event);
        byAttempt.set(attempt, group);
      }
    }
    for (const [attempt, group] of byAttempt) {
      if (group.length > 1) add({ code: "COO_RECOVERY_EVENT_DUPLICATE_FOR_ATTEMPT", severity: severity(partial), missionIds: [id], eventIds: group.map(event => event.id).filter((eventId): eventId is string => Boolean(eventId)), title: "Récupérations dupliquées pour la même tentative", details: `Plusieurs événements de reaper (${group.length}) sont enregistrés pour la tentative ${attempt}.`, recommendation: "Vérifier l'idempotence du reaper et la chronologie des événements; ne pas relancer la mission automatiquement." });
    }

    const retryAndFailureEvents = missionEvents.filter(event => DISPOSITION_EVENTS.has(event.event_type));
    const dispositionsByAttempt = new Map<number, CooRecoveryStateEvent[]>();
    for (const event of retryAndFailureEvents) {
      const payload = isRecord(event.payload) ? event.payload : {};
      const attempt = readAttempt(payload);
      const max = readMaxAttempts(payload);
      const retryable = payload.retryable;
      if (attempt === undefined || max === undefined || typeof retryable !== "boolean") {
        add({ code: "COO_RECOVERY_DISPOSITION_METADATA_INVALID", severity: severity(partial), missionIds: [id], eventIds: event.id ? [event.id] : [], title: "Métadonnées d'échec/retry invalides", details: `L'événement ${event.event_type} ne fournit pas attempt, maxAttempts et retryable valides.`, recommendation: "Vérifier la classification de retry persistée et ne pas relancer en déduisant une disposition manquante." });
      } else {
        const group = dispositionsByAttempt.get(attempt) ?? [];
        group.push(event);
        dispositionsByAttempt.set(attempt, group);
        if (event.event_type === "mission.retry_scheduled") {
          const delay = safeInteger(payload.next_delay_seconds, 1);
          if (!retryable || attempt >= max || delay === undefined) add({ code: "COO_RECOVERY_RETRY_DISPOSITION_INCONSISTENT", severity: severity(partial), missionIds: [id], eventIds: event.id ? [event.id] : [], title: "Retry planifié incohérent", details: `Le retry est retryable=${retryable}, attempt=${attempt}/${max}, délai=${String(payload.next_delay_seconds)}.`, recommendation: "Vérifier la décision retry, le plafond et le délai; refuser une reprise non conforme." });
        } else if (event.event_type === "mission.failed" && retryable && attempt < max) {
          add({ code: "COO_RECOVERY_FAILURE_PREMATURE_TERMINAL", severity: severity(partial), missionIds: [id], eventIds: event.id ? [event.id] : [], title: "Échec terminal avant le plafond de tentatives", details: `L'événement mission.failed indique retryable=true et attempt=${attempt} < maxAttempts=${max}.`, recommendation: "Vérifier la classification du worker et les conditions terminales; ne pas requeue sans décision explicite." });
        }
      }
    }
    for (const [attempt, group] of dispositionsByAttempt) {
      const hasRetry = group.some(event => event.event_type === "mission.retry_scheduled");
      const hasFailure = group.some(event => event.event_type === "mission.failed");
      if (hasRetry && hasFailure) add({ code: "COO_RECOVERY_CONFLICTING_DISPOSITIONS_SAME_ATTEMPT", severity: severity(partial), missionIds: [id], eventIds: group.map(event => event.id).filter((eventId): eventId is string => Boolean(eventId)), title: "Retry et échec terminal contradictoires pour la même tentative", details: `La tentative ${attempt} possède à la fois mission.retry_scheduled et mission.failed.`, recommendation: "Réconcilier la disposition terminale et l'idempotence des événements avant toute reprise." });
    }

    const latestRecovery = reaperEvents[reaperEvents.length - 1];
    if (latestRecovery) {
      const recoveryTime = eventTime(latestRecovery) as number;
      const newerDisposition = missionEvents.some(event => DISPOSITION_EVENTS.has(event.event_type) && (eventTime(event) as number) > recoveryTime);
      const newerProgress = missionEvents.some(event => PROGRESS_EVENTS.has(event.event_type) && (eventTime(event) as number) > recoveryTime);
      if (!newerDisposition && !newerProgress) {
        const payload = isRecord(latestRecovery.payload) ? latestRecovery.payload : {};
        const recoveredStatus = payload.recoveredStatus;
        const currentStatusMatches = status === recoveredStatus || (recoveredStatus === "queued" && status === "running" && tokenPresent && expiry !== undefined && generatedAt !== undefined && expiry > generatedAt);
        if ((recoveredStatus === "queued" || recoveredStatus === "failed") && !currentStatusMatches) add({ code: "COO_RECOVERY_CURRENT_STATUS_MISMATCH", severity: severity(partial), missionIds: [id], eventIds: latestRecovery.id ? [latestRecovery.id] : [], title: "Statut courant incompatible avec la dernière récupération", details: `Le dernier reaper a enregistré ${recoveredStatus}, mais le statut courant est ${status || "inconnu"} sans événement de transition ultérieur.`, recommendation: "Vérifier la transition worker/reaper et l'audit avant toute reprise manuelle." });
      }
    }

    const latestDisposition = retryAndFailureEvents[retryAndFailureEvents.length - 1];
    if (latestDisposition) {
      const latestTime = eventTime(latestDisposition) as number;
      const newerProgress = missionEvents.some(event => PROGRESS_EVENTS.has(event.event_type) && (eventTime(event) as number) > latestTime);
      if (!newerProgress) {
        if (latestDisposition.event_type === "mission.retry_scheduled" && status === "failed") add({ code: "COO_RECOVERY_FAILED_STATUS_AFTER_RETRY", severity: severity(partial), missionIds: [id], eventIds: latestDisposition.id ? [latestDisposition.id] : [], title: "Mission failed après un retry sans transition terminale auditée", details: "Le dernier événement de disposition planifie un retry, mais le statut courant est failed sans événement mission.failed ultérieur.", recommendation: "Vérifier la récupération, le worker et l'ordre de persistance des événements." });
        if (latestDisposition.event_type === "mission.failed" && status === "queued") add({ code: "COO_RECOVERY_QUEUED_STATUS_AFTER_FAILURE", severity: severity(partial), missionIds: [id], eventIds: latestDisposition.id ? [latestDisposition.id] : [], title: "Mission queued après un échec terminal sans retry auditée", details: "Le dernier événement indique un échec terminal, mais le statut courant est queued sans événement mission.retry_scheduled ultérieur.", recommendation: "Vérifier la transition de réouverture et exiger une trace de retry avant le redispatch." });
      }
    }
  }

  return { summary: { findingCount: findings.length }, coverage: { partial }, findings };
}
