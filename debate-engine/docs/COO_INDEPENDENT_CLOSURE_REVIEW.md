# Contrôle indépendant avant clôture d'une mission COO

La revue d'évidence produite par le worker est consultative : elle conserve `closureEligible: false` et ne clôture jamais une mission à elle seule.

La clôture humaine exige séparément :
- un verdict d'évidence `accepted` ;
- un reviewer-agent présent et distinct de l'agent exécutant ;
- un décideur humain autorisé ;
- un décideur distinct de l'auteur, du responsable opérationnel, des exécutants humains des tâches et d'un décideur final antérieur ;
- une liste non vide de tâches attendues, avec des identifiants valides et uniques ;
- toutes les tâches attendues terminées à 100 % avec un livrable concret ;
- au moins un livrable de mission enregistré.

Toute identité d'auteur manquante, tout conflit d'intérêts, toute liste de tâches absente/incohérente ou toute preuve de revue incomplète entraîne un refus fermé. Le contrôle ne modifie aucune donnée métier avant que ces conditions soient satisfaites.

La validation des tâches attendues est pure et locale : aucune migration ou écriture DB supplémentaire n'est requise.

## Agent-level reviewer independence

The independent evidence reviewer agent must be distinct from the mission's primary agent and from every agent assigned to an operational task in that mission. The closure route reads `assigned_agent_id` for all operational tasks and fails closed if the reviewer agent appears in that execution set. This is separate from the human decision-maker check: a human approver must also be distinct from the mission author, operational owner, task executors and prior final decision maker.
