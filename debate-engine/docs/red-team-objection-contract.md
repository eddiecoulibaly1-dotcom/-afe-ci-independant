# Contrat de recevabilité des objections Red Team

Une critique n'est considérée comme terminée que si sa structure permet au Judge de la confronter à une affirmation précise de l'Architecte.

Règles appliquées par le moteur lors de l'étape progressive Red Team :

- Une réponse avec le verdict `challenge` doit contenir au moins une objection.
- Chaque objection doit référencer un `claimId` présent dans les affirmations de l'Architecte du même tour.
- Chaque objection doit contenir un argument non vide.
- Une objection de sévérité `high` ou `critical` doit indiquer au moins un élément de preuve ou une vérification attendue dans `evidenceNeeded`.
- Une réponse non recevable n'est pas marquée `redTeamCompleted`; le Judge ne peut donc pas être appelé sur cette étape.

Ces contrôles valident la traçabilité et la complétude minimale, pas la vérité de l'objection. Le Judge doit encore déterminer si l'argument est pertinent, réfuté, non résolu ou étayé. Les références documentaires ne sont jamais inventées par ces contrôles.

Le contrat s'applique au parcours progressif `runDebateAgentStep`. Le parcours complet `runDebate` conserve son comportement historique dans ce lot; son alignement avec la validation progressive doit faire l'objet d'une tranche distincte et de tests de compatibilité.
