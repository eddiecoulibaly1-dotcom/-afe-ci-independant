export type CooWorkerIdentitySeverity = "high" | "medium";

export type CooWorkerIdentityEvent = {
  id?: string;
  mission_id?: string | null;
  agent_id?: string | null;
  actor_type?: string | null;
  event_type: string;
  created_at?: string | null;
  payload?: unknown;
};

export type CooWorkerIdentityMission = { id: string; agent_id?: string | null };

export type CooWorkerIdentityFinding = {
  code: string;
  severity: CooWorkerIdentitySeverity;
  missionIds: string[];
  eventIds: string[];
  title: string;
  details: string;
  recommendation: string;
};

type RecordValue = Record<string, unknown>;
type LeaseState = {
  active: boolean;
  eventId?: string;
  acquiredAt?: number;
  agentId?: string;
  ownerId?: string;
  fencingToken?: number;
  attempt?: number;
  expiresAt?: number;
};

const ACQUISITION_EVENTS = new Set(["mission.lease_acquired", "mission.lease_replaced", "mission.claimed"]);
const RENEWAL_EVENTS = new Set(["mission.lease_renewed", "mission.lease_expiry_adjusted"]);
const RELEASE_EVENTS = new Set(["mission.lease_released"]);
const OWNER_FIELDS = ["leaseOwnerId", "lease_owner_id"] as const;
const WORKER_FIELDS = ["workerId", "worker_id", "agentId", "agent_id", "executingWorkerId", "executing_worker_id", "actorWorkerId", "actor_worker_id"] as const;
const ATTEMPT_FIELDS = ["attempt", "attemptNumber", "attempt_number"] as const;
const TOKEN_FIELDS = ["fencingToken", "fencing_token", "fenceToken", "fence_token"] as const;
const EXPIRY_FIELDS = ["leaseExpiresAt", "lease_expires_at", "leaseUntil", "lease_until", "expiresAt", "expires_at"] as const;

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown, fields: readonly string[]): string | undefined {
  if (!isRecord(value)) return undefined;
  for (const field of fields) {
    const candidate = value[field];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

function readSafeInteger(value: unknown, fields: readonly string[]): number | undefined {
  if (!isRecord(value)) return undefined;
  for (const field of fields) {
    const candidate = value[field];
    if (candidate === undefined || candidate === null || candidate === "") continue;
    const parsed = typeof candidate === "number" || typeof candidate === "string" ? Number(candidate) : NaN;
    if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

function readTime(value: unknown, fields: readonly string[]): number | undefined {
  const raw = readString(value, fields);
  if (!raw) return undefined;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function eventTime(event: CooWorkerIdentityEvent): number | undefined {
  if (typeof event.created_at !== "string" || !event.created_at.trim()) return undefined;
  const parsed = Date.parse(event.created_at);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function actor(event: CooWorkerIdentityEvent): string {
  return typeof event.actor_type === "string" ? event.actor_type.trim().toLowerCase() : "";
}

function rowAgent(event: CooWorkerIdentityEvent): string | undefined {
  return typeof event.agent_id === "string" && event.agent_id.trim() ? event.agent_id.trim() : undefined;
}

function isWorkerMutation(event: CooWorkerIdentityEvent): boolean {
  return actor(event) === "worker" && !ACQUISITION_EVENTS.has(event.event_type) &&
    !RENEWAL_EVENTS.has(event.event_type) && !RELEASE_EVENTS.has(event.event_type) &&
    !event.event_type.startsWith("mission.lease_");
}

export function buildCooWorkerIdentityIntegrityReport(input: {
  missions: CooWorkerIdentityMission[];
  events: CooWorkerIdentityEvent[];
  coverage?: { eventsTruncated?: boolean; missionsTruncated?: boolean };
}) {
  const partial = Boolean(input.coverage?.eventsTruncated || input.coverage?.missionsTruncated);
  const severity = (covered: boolean): CooWorkerIdentitySeverity => covered ? "medium" : "high";
  const findings: CooWorkerIdentityFinding[] = [];
  const add = (finding: CooWorkerIdentityFinding) => findings.push(finding);
  const missionById = new Map(input.missions.map(mission => [mission.id, mission]));
  const eventsByMission = new Map<string, CooWorkerIdentityEvent[]>();
  for (const event of input.events) {
    const missionId = typeof event.mission_id === "string" && event.mission_id.trim() ? event.mission_id.trim() : undefined;
    if (!missionId) continue;
    const list = eventsByMission.get(missionId) ?? [];
    list.push(event);
    eventsByMission.set(missionId, list);
  }

  for (const [missionId, missionEvents] of eventsByMission) {
    for (const event of missionEvents) {
      if (eventTime(event) !== undefined) continue;
      if (isWorkerMutation(event)) {
        add({
          code: "COO_WORKER_MUTATION_TIMESTAMP_MISSING",
          severity: "medium",
          missionIds: [missionId],
          eventIds: event.id ? [event.id] : [],
          title: "Mutation worker sans horodatage exploitable",
          details: "L'événement " + event.event_type + " ne peut pas être positionné dans la chronologie des leases.",
          recommendation: "Persistir un created_at serveur valide pour les événements worker et ne pas accepter de chronologie partielle comme preuve."
        });
      } else if (ACQUISITION_EVENTS.has(event.event_type) || RENEWAL_EVENTS.has(event.event_type) || RELEASE_EVENTS.has(event.event_type)) {
        add({
          code: "COO_LEASE_LIFECYCLE_TIMESTAMP_MISSING",
          severity: "medium",
          missionIds: [missionId],
          eventIds: event.id ? [event.id] : [],
          title: "Événement de lease sans horodatage exploitable",
          details: "L'événement " + event.event_type + " ne peut pas être positionné dans la chronologie d'audit.",
          recommendation: "Garantir un horodatage serveur pour chaque acquisition, renouvellement et release de lease."
        });
      }
    }

    const enrichedAcquisitions = missionEvents.filter(event =>
      ["mission.lease_acquired", "mission.lease_replaced"].includes(event.event_type) &&
      readSafeInteger(isRecord(event.payload) ? event.payload : {}, TOKEN_FIELDS) !== undefined
    );
    const deduplicatedEvents = missionEvents.filter(event => {
      if (event.event_type !== "mission.claimed") return true;
      const payload = isRecord(event.payload) ? event.payload : {};
      const attempt = readSafeInteger(payload, ATTEMPT_FIELDS);
      const time = eventTime(event);
      return !enrichedAcquisitions.some(acquisition => {
        const acquisitionPayload = isRecord(acquisition.payload) ? acquisition.payload : {};
        const acquisitionAttempt = readSafeInteger(acquisitionPayload, ATTEMPT_FIELDS);
        const acquisitionTime = eventTime(acquisition);
        if (attempt !== undefined && acquisitionAttempt !== undefined && attempt !== acquisitionAttempt) return false;
        if (time !== undefined && acquisitionTime !== undefined && Math.abs(time - acquisitionTime) > 60_000) return false;
        return true;
      });
    });
    const sorted = deduplicatedEvents.filter(event => eventTime(event) !== undefined).sort((a, b) => (eventTime(a) as number) - (eventTime(b) as number));
    let lease: LeaseState | undefined;
    const ownerAcquisitions = new Map<string, { token?: number; eventId?: string }>();

    for (const event of sorted) {
      const payload = isRecord(event.payload) ? event.payload : {};
      const time = eventTime(event);
      const rowAgentId = rowAgent(event);
      const agentId = rowAgentId ?? readString(payload, WORKER_FIELDS);
      const ownerId = readString(payload, OWNER_FIELDS);
      const token = readSafeInteger(payload, TOKEN_FIELDS);
      const attempt = readSafeInteger(payload, ATTEMPT_FIELDS);
      const expiresAt = readTime(payload, EXPIRY_FIELDS);

      if (ACQUISITION_EVENTS.has(event.event_type)) {
        if (!agentId) {
          add({
            code: "COO_LEASE_ACQUISITION_WORKER_ID_MISSING",
            severity: "medium",
            missionIds: [missionId],
            eventIds: event.id ? [event.id] : [],
            title: "Acquisition de lease sans agent identifié",
            details: "L'événement " + event.event_type + " ne contient pas d'agent_id ni d'identité worker dans son payload.",
            recommendation: "Conserver l'agent_id du claim dans chaque événement d'acquisition afin de corréler les mutations avec le worker autorisé."
          });
        }
        if (!ownerId && payload.instrumentation === "db_trigger") {
          add({
            code: "COO_LEASE_OWNER_ID_MISSING",
            severity: "medium",
            missionIds: [missionId],
            eventIds: event.id ? [event.id] : [],
            title: "Identifiant de propriétaire de lease absent",
            details: "L'événement " + event.event_type + " ne contient pas leaseOwnerId.",
            recommendation: "Persister un identifiant opaque unique de propriétaire de lease et le propager dans les mutations worker."
          });
        }
        if (ownerId && ownerAcquisitions.has(ownerId)) {
          const prior = ownerAcquisitions.get(ownerId)!;
          if (token !== undefined && prior.token !== undefined && token !== prior.token) {
            add({
              code: "COO_LEASE_OWNER_ID_REUSED_ACROSS_ACQUISITIONS",
              severity: severity(partial),
              missionIds: [missionId],
              eventIds: [prior.eventId, event.id].filter((id): id is string => Boolean(id)),
              title: "Lease owner ID réutilisé pour une nouvelle acquisition",
              details: "Le même leaseOwnerId est réutilisé avec un fencing token différent (" + prior.token + " → " + token + ").",
              recommendation: "Générer un nouvel identifiant de lease-owner à chaque nouvelle acquisition ou remplacement de lease."
            });
          }
        }
        if (ownerId) ownerAcquisitions.set(ownerId, { token, eventId: event.id });
        lease = { active: true, eventId: event.id, acquiredAt: time, agentId, ownerId, fencingToken: token, attempt, expiresAt };
        continue;
      }

      if (RENEWAL_EVENTS.has(event.event_type)) {
        if (lease?.active) {
          if (agentId && lease.agentId && agentId !== lease.agentId) {
            add({
              code: "COO_LEASE_RENEWAL_AGENT_MISMATCH",
              severity: severity(partial),
              missionIds: [missionId],
              eventIds: [lease.eventId, event.id].filter((id): id is string => Boolean(id)),
              title: "Renouvellement attribué à un autre agent",
              details: "Le renouvellement est attribué à " + agentId + ", alors que l'acquisition active est attribuée à " + lease.agentId + ".",
              recommendation: "Vérifier que seul le worker propriétaire peut renouveler la lease et que la RPC vérifie le token courant."
            });
          }
          if (ownerId && lease.ownerId && ownerId !== lease.ownerId) {
            add({
              code: "COO_LEASE_RENEWAL_OWNER_MISMATCH",
              severity: severity(partial),
              missionIds: [missionId],
              eventIds: [lease.eventId, event.id].filter((id): id is string => Boolean(id)),
              title: "Renouvellement avec un leaseOwnerId différent",
              details: "Le leaseOwnerId du renouvellement ne correspond pas à celui de la lease active.",
              recommendation: "Refuser le renouvellement si l'identifiant du propriétaire ou le fencing token ne correspond pas à la lease active."
            });
          }
          lease = { ...lease, eventId: event.id, expiresAt: expiresAt ?? lease.expiresAt };
        }
        continue;
      }

      if (RELEASE_EVENTS.has(event.event_type)) {
        if (lease) lease = { ...lease, active: false, eventId: event.id };
        continue;
      }

      if (!isWorkerMutation(event)) continue;
      const mutationAgentId = rowAgentId ?? readString(payload, WORKER_FIELDS);
      if (!rowAgentId) {
        add({
          code: "COO_WORKER_MUTATION_AGENT_ID_MISSING",
          severity: "medium",
          missionIds: [missionId],
          eventIds: event.id ? [event.id] : [],
          title: "Mutation worker sans agent_id de ligne",
          details: "L'événement " + event.event_type + " est marqué actor_type=worker mais sa ligne d'audit ne contient pas agent_id.",
          recommendation: "Conserver agent_id sur les événements worker et ne pas déduire l'identité à partir du payload seul."
        });
      }
      const payloadWorkerId = readString(payload, WORKER_FIELDS);
      if (rowAgentId && payloadWorkerId && rowAgentId !== payloadWorkerId) {
        add({
          code: "COO_WORKER_EVENT_ACTOR_ID_MISMATCH",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: event.id ? [event.id] : [],
          title: "Identité worker contradictoire dans l'événement",
          details: "agent_id de la ligne (" + rowAgentId + ") ne correspond pas au worker indiqué dans le payload (" + payloadWorkerId + ").",
          recommendation: "Utiliser une seule identité serveur de worker et vérifier la cohérence entre la ligne d'audit et le payload."
        });
      }
      if (!lease || lease.acquiredAt === undefined || time === undefined) {
        const assignedAgent = missionById.get(missionId)?.agent_id;
        add({
          code: "COO_WORKER_MUTATION_LEASE_IDENTITY_COVERAGE_MISSING",
          severity: "medium",
          missionIds: [missionId],
          eventIds: event.id ? [event.id] : [],
          title: "Attribution worker non corrélable à une acquisition de lease",
          details: "Aucune acquisition de lease antérieure exploitable n'est présente dans la fenêtre d'audit pour cette mutation worker. Agent actuellement assigné : " + (assignedAgent ?? "non renseigné") + "; cette affectation courante n'est pas utilisée comme preuve historique.",
          recommendation: "Garantir la couverture des événements d'acquisition et de remplacement de lease avant de conclure sur l'identité du worker."
        });
        continue;
      }
      if (!lease.active) {
        add({
          code: "COO_STALE_WORKER_MUTATION_AFTER_LEASE_RELEASE",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [lease.eventId, event.id].filter((id): id is string => Boolean(id)),
          title: "Mutation worker après libération de lease",
          details: "L'événement " + event.event_type + " est survenu après une libération de lease documentée.",
          recommendation: "Refuser les écritures après release et vérifier que le worker a été arrêté ou fenced avant toute nouvelle mutation."
        });
        continue;
      }
      if (mutationAgentId && lease.agentId && mutationAgentId !== lease.agentId) {
        add({
          code: "COO_STALE_WORKER_MUTATION_AGENT_MISMATCH",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [lease.eventId, event.id].filter((id): id is string => Boolean(id)),
          title: "Mutation effectuée par un worker obsolète",
          details: "La mutation worker est attribuée à " + mutationAgentId + ", alors que la lease active est attribuée à " + lease.agentId + ".",
          recommendation: "Fencer les écritures côté RPC avec l'identité du worker et la lease active; ne pas accepter de mutation d'un ancien worker."
        });
      }
      const mutationOwnerId = readString(payload, OWNER_FIELDS);
      if (mutationOwnerId && lease.ownerId && mutationOwnerId !== lease.ownerId) {
        add({
          code: "COO_STALE_WORKER_MUTATION_OWNER_MISMATCH",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [lease.eventId, event.id].filter((id): id is string => Boolean(id)),
          title: "Mutation liée à un ancien lease-owner",
          details: "Le leaseOwnerId de la mutation ne correspond pas à l'identifiant de la lease active.",
          recommendation: "Propager le leaseOwnerId actif et le vérifier côté serveur avant d'accepter la mutation."
        });
      }
      const mutationAttempt = readSafeInteger(payload, ATTEMPT_FIELDS);
      if (mutationAttempt !== undefined && lease.attempt !== undefined && mutationAttempt < lease.attempt) {
        add({
          code: "COO_STALE_WORKER_MUTATION_ATTEMPT",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [lease.eventId, event.id].filter((id): id is string => Boolean(id)),
          title: "Mutation issue d'une tentative obsolète",
          details: "La mutation porte l attempt " + mutationAttempt + ", alors que la lease active est sur l attempt " + lease.attempt + ".",
          recommendation: "Fencer les mutations avec le numéro de tentative courant et refuser les écritures des tentatives antérieures."
        });
      }
      const mutationToken = readSafeInteger(payload, TOKEN_FIELDS);
      if (mutationToken !== undefined && lease.fencingToken !== undefined && mutationToken < lease.fencingToken) {
        add({
          code: "COO_STALE_WORKER_MUTATION_FENCING_TOKEN",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [lease.eventId, event.id].filter((id): id is string => Boolean(id)),
          title: "Mutation issue d'un fencing token obsolète",
          details: "La mutation porte le fencing token " + mutationToken + ", inférieur au token actif " + lease.fencingToken + ".",
          recommendation: "Vérifier strictement le fencing token côté RPC/DB avant toute écriture worker."
        });
      }
    }
  }

  const severityCounts = findings.reduce((counts, finding) => {
    counts[finding.severity] = (counts[finding.severity] ?? 0) + 1;
    return counts;
  }, {} as Record<CooWorkerIdentitySeverity, number>);
  const workerMutationIds = new Set(input.events.filter(isWorkerMutation).map(event => event.id).filter((id): id is string => Boolean(id)));
  const staleMutationIds = new Set(findings
    .filter(finding => finding.code.startsWith("COO_STALE_WORKER_MUTATION"))
    .flatMap(finding => finding.eventIds)
    .filter(id => workerMutationIds.has(id)));
  return {
    summary: {
      findingCount: findings.length,
      staleWorkerMutationCount: staleMutationIds.size,
      missingIdentityCount: new Set(findings
        .filter(finding => finding.code.includes("AGENT_ID_MISSING") || finding.code.includes("WORKER_ID_MISSING") || finding.code.includes("OWNER_ID_MISSING"))
        .flatMap(finding => finding.eventIds)).size,
      severityCounts
    },
    findings
  };
}