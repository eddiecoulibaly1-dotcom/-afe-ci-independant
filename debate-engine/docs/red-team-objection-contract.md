# Contrat de recevabilité des objections Red Team

Une critique n'est considérée comme terminée que si sa structure permet au Judge de la confronter à une affirmation précise de l'Architecte.

Règles appliquées par le moteur lors de l'étape progressive Red Team :

- Une réponse avec le verdict `challenge` doit contenir au moins une objection.
- Chaque objection doit référencer un `claimId` présent dans les affirmations de l'Architecte du même tour.
- Chaque objection doit contenir un argument non vide.
- Une objection de sévérité `high` ou `critical` doit indiquer au moins un élément de preuve ou une vérification attendue dans `evidenceNeeded`.
- Une réponse non recevable n'est pas marquée `redTeamCompleted`; le Judge ne peut donc pas être appelé sur cette étape.

Ces contrôles valident la traçabilité et la complétude minimale, pas la vérité de l'objection. Le Judge doit encore déterminer si l'argument est pertinent, réfuté, non résolu ou étayé. Les références documentaires ne sont jamais inventées par ces contrôles.

Le même validateur est appelé par les deux parcours : `runDebateAgentStep` et `runDebate`. Dans le parcours complet, une critique non recevable interrompt le tour avant tout appel au Judge; après validation réussie, `redTeamCompleted` est persisté à `true` dans l'objet retourné. Dans le parcours progressif, l'étape n'est pas marquée terminée tant que la validation n'a pas réussi.

## État terminal du parcours complet

À la fin de `runDebate`, le statut du débat doit refléter le statut du verdict du dernier tour : `converged` ou `provisional` sont conservés ; `revise` et `unresolved` restent exposés comme `unresolved` au niveau du débat. Le statut global ne doit jamais contredire `finalDecision.status`.
