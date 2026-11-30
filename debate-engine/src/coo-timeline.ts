export type CooTimelineEvent = {
  id?: string | null;
  mission_id?: string | null;
  event_type?: string | null;
  actor_type?: string | null;
  actor_id?: string | null;
  created_at?: string | null;
  payload?: Record<string, unknown> | null;
};

export type CooTimelineEntry = {
  eventId: string;
  missionId: string | null;
  traceId: string;
  traceIdSource: "event" | "mission" | "legacy";
  state: string;
  label: string;
  occurredAt: string | null;
  actor: string;
  reason: string | null;
  eventType: string;
};

const eventLabels: Record<string, { state: string; label: string }> = {
  "coo.mission.created": { state: "planned", label: "Mission créée / planifiée" },
  "coo.task.created": { state: "assigned", label: "Tâche créée et affectée" },
  "coo.task.updated": { state: "progress", label: "Tâche mise à jour" },
  "coo.mission.updated": { state: "progress", label: "Mission mise à jour" },
  "mission.claimed": { state: "started", label: "Mission prise en charge" },
  "mission.started": { state: "started", label: "Exécution démarrée" },
  "mission.progress.updated": { state: "progress", label: "Progression enregistrée" },
  "mission.blocked": { state: "blocked", label: "Mission bloquée" },
  "mission.retry_scheduled": { state: "retrying", label: "Nouvelle tentative planifiée" },
  "mission.failed": { state: "failed", label: "Échec de mission" },
  "mission.deliberation_incomplete": { state: "incomplete", label: "Exécution incomplète" },
  "mission.deliverables.submitted": { state: "submitted", label: "Livrables soumis" },
  "mission.evidence.reviewed": { state: "reviewed", label: "Revue indépendante enregistrée" },
  "mission.evidence.review.invalidated": { state: "review_invalidated", label: "Revue invalidée" },
  "mission.awaiting_coo_validation": { state: "awaiting_validation", label: "En attente de validation COO/DG" },
  "coo.mission.revision_requested": { state: "revision_required", label: "Correction demandée" },
  "coo.mission.human_decision": { state: "decision", label: "Décision humaine enregistrée" },
  "coo.mission.accepted": { state: "verified", label: "Clôture vérifiée" },
  "mission.completed": { state: "completed", label: "Mission achevée" }
};

function statusLabel(payload: Record<string, unknown>): { state: string; label: string } | null {
  const status = typeof payload.status === "string" ? payload.status : "";
  if (status === "done" || status === "completed") return { state: "completed", label: "Tâche achevée" };
  if (status === "blocked") return { state: "blocked", label: "Tâche bloquée" };
  if (status === "failed") return { state: "failed", label: "Tâche en échec" };
  if (status === "cancelled") return { state: "cancelled", label: "Tâche annulée" };
  if (status === "in_progress") return { state: "progress", label: "Tâche en cours" };
  if (status === "todo" || status === "queued") return { state: "assigned", label: "Tâche en attente" };
  return null;
}

function eventState(event: CooTimelineEvent): { state: string; label: string } {
  const payload = event.payload ?? {};
  if (event.event_type === "coo.task.updated") return statusLabel(payload) ?? (Number.isFinite(Number(payload.progressPercent)) ? { state: "progress", label: "Progression de tâche mise à jour" } : { state: "event", label: "Tâche mise à jour" });
  if (event.event_type === "coo.mission.updated") {
    if (typeof payload.blockedReason === "string" && payload.blockedReason.trim()) return { state: "blocked", label: "Blocage de mission enregistré" };
    return { state: "progress", label: "Progression de mission mise à jour" };
  }
  if (event.event_type === "coo.mission.human_decision") {
    const decision = typeof payload.decision === "string" ? payload.decision : typeof payload.status === "string" ? payload.status : "";
    if (decision === "accept" || decision === "accepted" || payload.reviewerVerdict === "accepted") return { state: "verified", label: "Décision de clôture acceptée" };
    if (decision === "request_revision" || decision === "revision_required") return { state: "revision_required", label: "Reprise demandée" };
    return { state: "decision", label: "Décision humaine enregistrée" };
  }
  return eventLabels[event.event_type ?? ""] ?? { state: "event", label: event.event_type || "Événement" };
}

export function buildCooMissionTimeline(events: CooTimelineEvent[], missionId: string, missionTraceId?: string | null): CooTimelineEntry[] {
  const fallbackTrace = typeof missionTraceId === "string" && missionTraceId.trim() ? missionTraceId.trim() : "mission:" + missionId;
  return events.map(event => {
    const payload = event.payload ?? {};
    const eventTrace = typeof payload.traceId === "string" && payload.traceId.trim() ? payload.traceId.trim() : null;
    const state = eventState(event);
    const reasonCandidate = payload.reason ?? payload.note ?? payload.error ?? payload.blockedReason ?? payload.revisionNote ?? payload.summary;
    const reason = typeof reasonCandidate === "string" && reasonCandidate.trim() ? reasonCandidate.trim().slice(0, 2000) : null;
    const actor = [event.actor_type || "acteur non renseigné", event.actor_id || ""].filter(Boolean).join(" · ");
    return {
      eventId: event.id || event.event_type || "event",
      missionId: event.mission_id || missionId,
      traceId: eventTrace || fallbackTrace,
      traceIdSource: eventTrace ? "event" as const : missionTraceId ? "mission" as const : "legacy" as const,
      state: state.state,
      label: state.label,
      occurredAt: event.created_at || null,
      actor,
      reason,
      eventType: event.event_type || "unknown"
    };
  }).sort((a, b) => {
    const ta = a.occurredAt ? Date.parse(a.occurredAt) : 0;
    const tb = b.occurredAt ? Date.parse(b.occurredAt) : 0;
    return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
  });
}
