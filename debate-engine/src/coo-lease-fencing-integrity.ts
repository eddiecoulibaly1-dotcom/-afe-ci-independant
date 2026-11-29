export type CooLeaseFencingSeverity = "high" | "medium";

export type CooLeaseFencingEvent = {
  id?: string;
  mission_id?: string | null;
  event_type: string;
  created_at?: string | null;
  payload?: unknown;
};

export type CooLeaseFencingFinding = {
  code: string;
  severity: CooLeaseFencingSeverity;
  missionIds: string[];
  eventIds: string[];
  title: string;
  details: string;
  recommendation: string;
};

type RecordValue = Record<string, unknown>;

const TOKEN_FIELDS = ["fencingToken", "fencing_token", "fenceToken", "fence_token"] as const;
const OWNER_FIELDS = ["leaseOwner", "lease_owner", "workerId", "worker_id", "claimedBy", "claimed_by", "leaseHolder", "lease_holder", "ownerId", "owner_id", "leaseOwnerId", "lease_owner_id"] as const;
const EXPIRY_FIELDS = ["leaseExpiresAt", "lease_expires_at", "leaseUntil", "lease_until", "leaseExpiry", "lease_expiry", "expiresAt", "expires_at"] as const;

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(payload: RecordValue, fields: readonly string[]): string | undefined {
  for (const field of fields) {
    const value = payload[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function readToken(payload: RecordValue) {
  const present = TOKEN_FIELDS.some(field => Object.prototype.hasOwnProperty.call(payload, field));
  const values = TOKEN_FIELDS.map(field => payload[field]).filter(value => value !== undefined && value !== null);
  const parsed = values.map(value => {
    if (typeof value !== "number" && typeof value !== "string") return undefined;
    if (typeof value === "string" && !value.trim()) return undefined;
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  }).find(value => value !== undefined);
  return { present, token: parsed };
}

function eventTime(event: CooLeaseFencingEvent): number | undefined {
  if (typeof event.created_at !== "string") return undefined;
  const parsed = Date.parse(event.created_at);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function leaseClaim(event: CooLeaseFencingEvent): boolean {
  const type = event.event_type.toLowerCase();
  return /(lease|claim|fenc)/.test(type) &&
    /(claim|acquir|renew|reclaim|heartbeat|issued|worker_started|lease_started|replace)/.test(type);
}

function leaseLifecycle(event: CooLeaseFencingEvent): boolean {
  const type = event.event_type.toLowerCase();
  return /(lease|claim|fenc)/.test(type) &&
    /(claim|acquir|renew|reclaim|heartbeat|release|expire|fenc|lease)/.test(type);
}

function severity(partial: boolean): CooLeaseFencingSeverity {
  return partial ? "medium" : "high";
}

function expiryTime(payload: RecordValue): number | undefined {
  const raw = readString(payload, EXPIRY_FIELDS);
  if (!raw) return undefined;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function buildCooLeaseFencingIntegrityReport(input: {
  events: CooLeaseFencingEvent[];
  coverage?: { eventsTruncated?: boolean };
}) {
  const partial = Boolean(input.coverage?.eventsTruncated);
  const findings: CooLeaseFencingFinding[] = [];
  const add = (finding: CooLeaseFencingFinding) => findings.push(finding);
  const normalizedEvents = input.events.map(event => ({
    event,
    time: eventTime(event),
    payload: isRecord(event.payload) ? event.payload : {},
    missionId: typeof event.mission_id === "string" && event.mission_id.trim() ? event.mission_id.trim() : undefined
  })).filter(item => item.missionId);
  const enrichedAcquisitions = normalizedEvents.filter(item =>
    ["mission.lease_acquired", "mission.lease_replaced"].includes(item.event.event_type) && readToken(item.payload).token !== undefined
  );
  const events = normalizedEvents.filter(item => {
    if (item.event.event_type !== "mission.claimed") return true;
    const attempt = item.payload.attempt ?? item.payload.attemptNumber ?? item.payload.attempt_number;
    return !enrichedAcquisitions.some(acquisition => {
      if (acquisition.missionId !== item.missionId) return false;
      const enrichedAttempt = acquisition.payload.attempt ?? acquisition.payload.attemptNumber ?? acquisition.payload.attempt_number;
      if (attempt !== undefined && enrichedAttempt !== undefined && Number(attempt) !== Number(enrichedAttempt)) return false;
      if (item.time !== undefined && acquisition.time !== undefined && Math.abs(item.time - acquisition.time) > 60_000) return false;
      return true;
    });
  });

  const claimsByMission = new Map<string, typeof events>();
  for (const item of events) {
    if (!leaseClaim(item.event)) continue;
    const group = claimsByMission.get(item.missionId!) ?? [];
    group.push(item);
    claimsByMission.set(item.missionId!, group);
    const owner = readString(item.payload, OWNER_FIELDS);
    const token = readToken(item.payload);
    if (!owner) {
      add({
        code: "COO_LEASE_CLAIM_WORKER_ID_MISSING",
        severity: "medium",
        missionIds: [item.missionId!],
        eventIds: item.event.id ? [item.event.id] : [],
        title: "Attribution de lease sans identifiant worker",
        details: "L'événement d'acquisition/renouvellement ne permet pas d'identifier le propriétaire du lease.",
        recommendation: "Persistir l'identifiant worker/lease owner pour chaque acquisition et renouvellement."
      });
    }
    if (!token.present) {
      add({
        code: "COO_LEASE_CLAIM_FENCING_TOKEN_MISSING",
        severity: "medium",
        missionIds: [item.missionId!],
        eventIds: item.event.id ? [item.event.id] : [],
        title: "Attribution de lease sans fencing token",
        details: "Un événement d'acquisition/renouvellement de lease ne fournit aucun fencing token.",
        recommendation: "Persistir un fencing token monotone sur chaque acquisition et vérifier sa valeur côté écriture avant toute reprise."
      });
    } else if (token.token === undefined) {
      add({
        code: "COO_LEASE_FENCING_TOKEN_INVALID",
        severity: severity(partial),
        missionIds: [item.missionId!],
        eventIds: item.event.id ? [item.event.id] : [],
        title: "Fencing token invalide",
        details: "Le token présent n'est pas un entier sûr positif ou nul.",
        recommendation: "Vérifier le type, la génération et la persistance du token; ne pas réparer automatiquement l'historique."
      });
    }
  }

  if (claimsByMission.size === 0) {
    add({
      code: "COO_LEASE_FENCING_LIFECYCLE_EVENT_COVERAGE_MISSING",
      severity: "medium",
      missionIds: [],
      eventIds: [],
      title: "Audit des acquisitions/renouvellements de lease non couvert",
      details: "Aucun événement d'acquisition ou de renouvellement de lease n'est présent dans le flux borné. L'audit ne peut donc pas confirmer la monotonie du fencing token ni l'identité du worker; le contrôle d'état courant ne vérifie que la présence et l'expiration de lease.",
      recommendation: "Ajouter une instrumentation d'événements de claim/renewal/release/reaper et les inclure dans la réconciliation. La vérification côté RPC/DB du fencing reste requise."
    });
  }


  for (const [missionId, claims] of claimsByMission) {
    const timedClaims = claims.filter(item => item.time !== undefined).sort((a, b) => (a.time as number) - (b.time as number));
    let previousToken: number | undefined;
    let previousOwner: string | undefined;
    let previousEventId: string | undefined;
    for (const item of timedClaims) {
      const token = readToken(item.payload).token;
      const owner = readString(item.payload, OWNER_FIELDS);
      if (token !== undefined) {
        if (previousToken !== undefined && token < previousToken) {
          add({
            code: "COO_LEASE_FENCING_TOKEN_NON_MONOTONIC",
            severity: severity(partial),
            missionIds: [missionId],
            eventIds: [previousEventId, item.event.id].filter((id): id is string => Boolean(id)),
            title: "Fencing token non monotone",
            details: `Le token passe de ${previousToken} à ${token} dans l'ordre temporel des acquisitions.`,
            recommendation: "Vérifier la séquence de réservation, le compteur durable et le fencing côté écriture; ne pas relancer le worker avant clarification."
          });
        }
        if (previousToken !== undefined && token === previousToken && owner && previousOwner && owner !== previousOwner) {
          add({
            code: "COO_LEASE_FENCING_TOKEN_REUSED_FOR_DIFFERENT_OWNER",
            severity: severity(partial),
            missionIds: [missionId],
            eventIds: [previousEventId, item.event.id].filter((id): id is string => Boolean(id)),
            title: "Fencing token réutilisé par un autre worker",
            details: `Le token ${token} est associé successivement à ${previousOwner} puis ${owner}.`,
            recommendation: "Confirmer que chaque changement de propriétaire incrémente le fencing token et que les mutations refusent les tokens obsolètes."
          });
        }
        previousToken = token;
        previousEventId = item.event.id;
      }
      if (owner) previousOwner = owner;
    }

    // A lease acquired by a different worker while a prior owner's recorded lease is still live is suspicious.
    for (let i = 0; i < timedClaims.length; i++) {
      const prior = timedClaims[i];
      const priorOwner = readString(prior.payload, OWNER_FIELDS);
      const priorExpiry = expiryTime(prior.payload);
      if (!priorOwner || priorExpiry === undefined) continue;
      for (let j = i + 1; j < timedClaims.length; j++) {
        const next = timedClaims[j];
        if ((next.time as number) >= priorExpiry) break;
        const nextOwner = readString(next.payload, OWNER_FIELDS);
        if (!nextOwner || nextOwner === priorOwner) continue;
        const priorToken = readToken(prior.payload).token;
        const nextToken = readToken(next.payload).token;
        if (priorToken !== undefined && nextToken !== undefined && nextToken > priorToken) continue;
        add({
          code: "COO_LEASE_OWNER_OVERLAP_WITHOUT_FRESH_FENCE",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [prior.event.id, next.event.id].filter((id): id is string => Boolean(id)),
          title: "Leases de workers potentiellement chevauchantes",
          details: `Le lease de ${priorOwner} expire après la prise de lease de ${nextOwner}; le nouveau token n'est pas strictement supérieur.`,
          recommendation: "Vérifier l'expiration réelle, le fencing token et la transaction d'acquisition avant de reprendre la mission."
        });
        break;
      }
    }
  }

  // Mutations after a newer lease must carry the latest fencing token and, if supplied, the current owner.
  for (const [missionId, claims] of claimsByMission) {
    const timedClaims = claims.filter(item => item.time !== undefined).sort((a, b) => (a.time as number) - (b.time as number));
    const missionEvents = events.filter(item => item.missionId === missionId && item.time !== undefined).sort((a, b) => (a.time as number) - (b.time as number));
    for (const item of missionEvents) {
      if (leaseLifecycle(item.event)) continue;
      const itemToken = readToken(item.payload).token;
      const itemOwner = readString(item.payload, OWNER_FIELDS);
      const priorClaims = timedClaims.filter(claim => (claim.time as number) <= (item.time as number));
      if (!priorClaims.length) continue;
      const latest = priorClaims[priorClaims.length - 1];
      const latestToken = readToken(latest.payload).token;
      const latestOwner = readString(latest.payload, OWNER_FIELDS);
      if (itemToken !== undefined && latestToken !== undefined && itemToken < latestToken) {
        add({
          code: "COO_LEASE_STALE_FENCING_TOKEN_ON_MUTATION",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [latest.event.id, item.event.id].filter((id): id is string => Boolean(id)),
          title: "Mutation avec fencing token obsolète",
          details: `L'événement ${item.event.event_type} porte le token ${itemToken}, inférieur au dernier token acquis ${latestToken}.`,
          recommendation: "Refuser la mutation côté serveur si le token ne correspond pas au fencing token courant; inspecter le worker retardataire."
        });
      }
      if (itemOwner && latestOwner && itemOwner !== latestOwner) {
        add({
          code: "COO_LEASE_OWNER_MISMATCH_ON_MUTATION",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [latest.event.id, item.event.id].filter((id): id is string => Boolean(id)),
          title: "Mutation attribuée à un worker différent du lease courant",
          details: `L'événement est attribué à ${itemOwner}, alors que le lease courant appartient à ${latestOwner}.`,
          recommendation: "Vérifier l'identité du worker et l'application du fencing avant d'accepter la mutation."
        });
      }
      const hasLeaseContext = Boolean(itemOwner || readToken(item.payload).present || expiryTime(item.payload) !== undefined);
      const itemTokenData = readToken(item.payload);
      if (hasLeaseContext && itemTokenData.present && itemTokenData.token === undefined) {
        add({
          code: "COO_LEASE_MUTATION_FENCING_TOKEN_INVALID",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: item.event.id ? [item.event.id] : [],
          title: "Fencing token de mutation invalide",
          details: `L'événement ${item.event.event_type} contient un token non entier sûr ou négatif.`,
          recommendation: "Vérifier le token transmis par le worker et refuser les mutations avec un fencing token invalide."
        });
      }
      if (hasLeaseContext && !itemTokenData.present) {
        add({
          code: "COO_LEASE_MUTATION_FENCING_TOKEN_MISSING",
          severity: "medium",
          missionIds: [missionId],
          eventIds: item.event.id ? [item.event.id] : [],
          title: "Mutation liée à un worker sans fencing token",
          details: `L'événement ${item.event.event_type} est attribué ou associé à un lease mais ne porte aucun fencing token.`,
          recommendation: "Inclure le fencing token courant dans les mutations worker et vérifier sa valeur côté serveur."
        });
      }
      const expiry = expiryTime(item.payload) ?? (hasLeaseContext ? expiryTime(latest.payload) : undefined);
      if (hasLeaseContext && expiry !== undefined && expiry < (item.time as number)) {
        add({
          code: "COO_LEASE_EXPIRED_AT_MUTATION",
          severity: severity(partial),
          missionIds: [missionId],
          eventIds: [latest.event.id, item.event.id].filter((id): id is string => Boolean(id)),
          title: "Mutation après expiration de lease",
          details: `L'événement ${item.event.event_type} est daté après l'expiration de lease enregistrée.`,
          recommendation: "Vérifier le renouvellement du lease et le fencing côté serveur; ne pas accepter une écriture après expiration."
        });
      }
    }
  }

  return {
    summary: { findingCount: findings.length },
    coverage: { partial },
    findings
  };
}
