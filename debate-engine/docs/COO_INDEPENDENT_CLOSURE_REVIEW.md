# Contrôle indépendant avant clôture d'une mission COO

La revue d'évidence produite par le worker est consultative : elle conserve `closureEligible: false` et ne clôture jamais une mission à elle seule.

La clôture humaine exige séparément :
- un verdict d'évidence `accepted` ;
- un reviewer-agent présent et distinct de l'agent exécutant ;
- un décideur humain autorisé ;
- un décideur distinct de l'auteur, du responsable opérationnel, des exécutants humains des tâches et d'un décideur final antérieur ;
- toutes les tâches terminées et leurs livrables vérifiés.

Toute identité d'auteur manquante, tout conflit d'intérêts ou toute preuve de revue incomplète entraîne un refus fermé. Le contrôle ne modifie aucune donnée métier avant que ces conditions soient satisfaites.
