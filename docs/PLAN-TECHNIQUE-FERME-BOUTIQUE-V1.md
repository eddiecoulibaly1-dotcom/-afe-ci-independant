# AFE-CI Ferme & Boutique — Plan technique V1

## Périmètre validé
Le programme complet comprend les 16 fonctionnalités validées par le propriétaire. Le développement est séquencé : les six premiers modules constituent la première tranche fonctionnelle ; les modules 7 à 16 sont planifiés ensuite, sans être activés prématurément.

## Règles d'environnement
- Branche de travail unique : `ferme/hatch-date-age-v1`.
- Projet Vercel de Preview dédié : `afe-ci-ferme-boutique-preview`.
- Interdiction de modifier Production, ses données, ses secrets ou ses déploiements.
- Aucun merge ni promotion en Production sans autorisation explicite.
- Stockage actuel local navigateur : préserver les sauvegardes et assurer des migrations additives.
- Pas de calcul métier présenté comme réel si les données sources sont absentes ou estimées.

## Architecture cible
- `ferme-core.js` : fonctions métier pures, déterministes et testables (calculs, validations, projections).
- `index.html` : interface mobile, tableaux de bord, formulaires et restitutions.
- `tests/` : tests unitaires des calculs et tests de non-régression du DOM / flux existants.
- Stockage : conserver le schéma local versionné ; pour synchronisation multi-appareils ultérieure, concevoir une API avec authentification, isolation par ferme et journal de synchronisation. Aucune migration cloud dans cette tranche.
- Unités : FCFA, kilogrammes, têtes et dates calendaires locales.

## Tranche 1 — six premières fonctionnalités
1. **Tableau de bord intelligent** : synthèse des effectifs, répartition par espèce, commandes ouvertes, stocks d'aliments, opérations financières et alertes sanitaires.
2. **Prévision des élevages** : âge réel depuis la date d'éclosion, âge cible de vente, date de disponibilité estimée, horizons configurables et autonomie alimentaire. Une prévision est signalée comme telle.
3. **Calendrier sanitaire et zootechnique** : échéances depuis les événements existants, statuts en retard / aujourd'hui / à venir, historique et lien au lot. Les protocoles et dates de vaccination restent validés par un vétérinaire.
4. **Coût de revient par animal** : dépenses attribuées à un lot (aliments, achat initial, santé, main-d'œuvre, énergie, transport et autres), total et coût par sujet vivant. Ne pas répartir des dépenses globales sans règle explicite.
5. **Poids et croissance** : registre de pesées datées, poids moyen/dernier poids, gain moyen quotidien et écart à un objectif. Une pesée échantillon doit être distinguée d'un poids individuel.
6. **Trésorerie prévisionnelle** : recettes/dépenses constatées, créances, échéances de paiement et dépenses planifiées ; vues 30/60/90 jours. Séparer réalisé et prévisionnel.

## Ordre d'implémentation
- Étape A : fonctions métier pures et tests unitaires.
- Étape B : interfaces de saisie et vues de synthèse, avec migrations additives.
- Étape C : tests de non-régression complets, contrôle mobile et validation manuelle sur Preview.
- Étape D : revue des données historiques et rapport de limites avant d'entamer le module suivant.

## Critères d'acceptation transversaux
- Les sauvegardes historiques restent importables ; aucune donnée existante n'est supprimée.
- Les dates absentes, invalides ou futures ne sont pas devinées.
- Les montants non valides et les effectifs négatifs sont rejetés.
- Les calculs sont reproductibles et testés avec cas limites.
- L'interface mobile reste utilisable au clavier et au tactile.
- Le mode local fonctionne sans réseau ; aucun appel d'écriture distant ajouté.
- CI et Preview doivent correspondre au même commit ; les résultats de tests sont rapportés sans extrapolation.

## Tranche 2 — fonctionnalités 7 à 16
7. Catalogue commercial partageable ; 8. réservations et acomptes ; 9. fidélisation ; 10. assistant IA connecté aux seules données autorisées ; 11. tâches récurrentes ; 12. employés et responsabilités ; 13. sauvegarde et synchronisation multi-téléphones ; 14. gestion documentaire ; 15. multi-sites ; 16. offline renforcé avec file d'attente et résolution de conflits.
Ces modules seront spécifiés et livrés progressivement après validation de la tranche 1.

## Clarifications de calcul — croissance et trésorerie

- Le gain moyen quotidien est calculé entre deux pesées datées et arrondi au gramme (`0,001 kg`). Il reste une moyenne d'échantillon, pas une mesure individuelle de chaque sujet.
- Les recettes et dépenses datées jusqu'à la date de référence alimentent la trésorerie enregistrée. Les écritures historiques sans date restent incluses pour préserver la compatibilité des anciens registres.
- Les dépenses datées après la date de référence ne réduisent pas la trésorerie enregistrée : elles sont présentées séparément comme dépenses prévisionnelles uniquement si elles tombent dans l'horizon demandé (1 à 365 jours).
- Les encaissements projetés proviennent uniquement des commandes encore ouvertes, avec une date de paiement attendue comprise dans l'horizon. Les commandes annulées ou livrées ne sont pas recomptées.
- Le solde prévisionnel est une estimation de pilotage (`trésorerie enregistrée + encaissements projetés - dépenses prévisionnelles`). Il ne remplace ni un rapprochement bancaire ni une comptabilité certifiée.
- Une date d'éclosion absente, invalide ou future ne doit jamais être remplacée par la date d'achat ou de mise en lot. L'âge reste alors explicitement indisponible.


## Complément — créances et prévision d'encaissement

- Les ventes partiellement encaissées du journal financier (saleTotal / balanceDue) sont incluses dans les créances, en complément des commandes ouvertes.
- Le champ facultatif expectedPaymentDate est saisi uniquement lorsqu'une échéance est connue. Seules les créances dotées d'une date valide comprise dans l'horizon sont intégrées aux encaissements projetés.
- Une créance sans date prévue reste visible dans le total des créances mais n'est pas supposée encaissée dans le solde prévisionnel.
- Les anciennes sauvegardes sans expectedPaymentDate restent compatibles ; aucune date n'est inventée.
