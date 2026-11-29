export type CooDecisionAuditRecoveryIssue = {
  code: string;
  severity?: "error" | "warning";
  message?: string;
};

export type CooDecisionAuditRecoveryDiagnosis = {
  status: "consistent" | "inconsistent" | "unverified";
  severity: "none" | "warning" | "critical";
  summary: string;
  recommendedNextStep: string;
  issueDiagnostics: Array<{ code: string; label: string; nextStep: string }>;
  preserveEvidence: string;
  automaticRepairAllowed: false;
  auditGatePassed: boolean;
};

const ISSUE_GUIDANCE: Record<string, { label: string; nextStep: string }> = {
  decision_audit_register_invalid: { label: "Registre DG absent ou mal formé", nextStep: "Comparer le registre persisté au plan immuable du run; ne pas reconstruire un registre qui contient déjà des décisions." },
  decision_audit_event_orphan: { label: "Événement DG orphelin", nextStep: "Vérifier le runId et decisionId de l'événement, puis comparer au registre attendu du run; conserver l'événement original." },
  decision_audit_record_orphan: { label: "Ligne d'audit DG orpheline", nextStep: "Vérifier entity_id, entity_type et decisionId; ne pas supprimer la ligne ni l'attribuer à une autre décision." },
  decision_audit_event_duplicate: { label: "Événements DG dupliqués", nextStep: "Lister les IDs et timestamps des événements dupliqués et déterminer s'ils correspondent à un retry; aucune suppression automatique." },
  decision_audit_record_duplicate: { label: "Entrées d'audit DG dupliquées", nextStep: "Comparer les IDs, acteurs, détails et timestamps des lignes dupliquées; préserver toutes les lignes avant une revue indépendante." },
  decision_audit_event_missing: { label: "Événement DG manquant", nextStep: "Confirmer la couverture complète et rechercher la décision dans les événements du workspace/run; ne pas fabriquer un événement rétroactif." },
  decision_audit_record_missing: { label: "Ligne d'audit DG manquante", nextStep: "Confirmer la couverture complète et rechercher l'audit du run; ne pas append automatiquement une ligne qui simulerait une preuve historique." },
  decision_audit_event_actor_mismatch: { label: "Identité de l'événement incohérente", nextStep: "Vérifier actor_id, actor_type et agent_id contre la session DG et l'agent COO du run; ne jamais réécrire l'attribution." },
  decision_audit_record_actor_mismatch: { label: "Identité ou périmètre de l'audit incohérent", nextStep: "Vérifier l'acteur et le périmètre workspace/run à partir des sources autorisées; ne jamais réattribuer l'audit automatiquement." },
  decision_audit_event_payload_mismatch: { label: "Contenu de l'événement divergent", nextStep: "Comparer décision, statut, note, required, runId et decisionId avec le registre persisté; conserver le payload original." },
  decision_audit_record_payload_mismatch: { label: "Contenu de l'audit divergent", nextStep: "Comparer details, décision, statut, required et decisionId avec le registre; préserver la ligne originale." },
  decision_audit_event_timestamp_mismatch: { label: "Timestamp de l'événement divergent", nextStep: "Comparer les timestamps UTC avec la décision source et les journaux d'authentification; documenter le décalage, sans réécriture." },
  decision_audit_record_timestamp_mismatch: { label: "Timestamp de l'audit divergent", nextStep: "Comparer le timestamp UTC de l'audit à la décision source et aux logs; documenter le décalage, sans réécriture." },
  decision_audit_timestamp_pair_mismatch: { label: "Chronologie événement/audit incohérente", nextStep: "Comparer les deux timestamps, les traces du retry et l'horloge du serveur; faire examiner toute correction par un humain." },
  decision_audit_coverage_truncated: { label: "Couverture de lecture limitée", nextStep: "Relancer une lecture read-only paginée ou partitionnée; tant que la couverture n'est pas complète, ne conclure ni à la présence ni à l'absence d'une preuve." },
};

export function diagnoseCooDecisionAuditRecovery(integrity: {
  status?: string;
  issues?: unknown;
  checkedDecisions?: number;
}): CooDecisionAuditRecoveryDiagnosis {
  const status = integrity?.status === "consistent" ? "consistent" : integrity?.status === "unverified" ? "unverified" : "inconsistent";
  const issues = Array.isArray(integrity?.issues) ? integrity.issues as CooDecisionAuditRecoveryIssue[] : [];
  const issueDiagnostics = issues.map(issue => {
    const guidance = ISSUE_GUIDANCE[issue?.code] ?? {
      label: "Anomalie d'audit non catégorisée",
      nextStep: "Conserver les données, examiner le code d'anomalie et les enregistrements source en lecture seule, puis escalader à la DG et à l'audit indépendant."
    };
    return { code: String(issue?.code ?? "unknown"), ...guidance };
  });
  const severity = status === "inconsistent" ? "critical" : status === "unverified" ? "warning" : "none";
  const summary = status === "consistent"
    ? "Les preuves du registre DG sont cohérentes; aucune correction n'est nécessaire."
    : status === "unverified"
      ? "La couverture des preuves est incomplète. Une vérification supplémentaire est requise avant de conclure."
      : "Une incohérence d'audit DG est détectée. La reprise reste bloquée jusqu'à une revue humaine.";
  const recommendedNextStep = status === "consistent"
    ? "Aucune action corrective. Conserver le résultat de réconciliation."
    : status === "unverified"
      ? "Compléter la couverture par des requêtes read-only paginées et relancer la réconciliation; ne pas interpréter les absences."
      : "Suspendre reprise et dispatch; effectuer une revue read-only workspace/run-scoped, préserver les preuves brutes et escalader à la DG/audit indépendant.";
  const preserveEvidence = "Conserver runId, decisionId, registre persisté, IDs et payloads bruts des événements/audits, timestamps UTC, fenêtre et limites de lecture, ainsi que le résultat de réconciliation.";
  return {
    status,
    severity,
    summary,
    recommendedNextStep,
    issueDiagnostics,
    preserveEvidence,
    automaticRepairAllowed: false,
    auditGatePassed: status === "consistent"
  };
}
