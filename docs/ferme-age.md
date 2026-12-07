# Compteur d’âge des lots — AFE-CI Ferme & Boutique

- La date d’éclosion (`hatchDate`) est indépendante de la date d’arrivée/achat (`date`) et de l’ancien champ historique `age`.
- Les lots existants sans date d’éclosion restent « Non renseigné » : aucune date n’est déduite.
- Les dates sont interprétées en calendrier local, validées strictement, et une date future est signalée sans calcul.
- L’âge est calculé en jours calendaires, puis présenté en semaines + jours. L’affichage se rafraîchit au chargement, au changement de date locale et au retour de visibilité.
- La migration locale additive versionne désormais les données en `schemaVersion: 3`. Le même normaliseur est appliqué au chargement `localStorage` et à l’import JSON; les champs personnalisés et historiques sont conservés, les collections malformées sont ramenées à des tableaux sûrs, et aucune date d’éclosion n’est inférée.
- L’export inclut la version courante; les sauvegardes historiques restent importables sans écraser silencieusement les champs connus.
- Limites : données toujours locales au navigateur; pas de synchronisation multi-appareils. Les tests couvrent le calcul d’âge, les dates, la migration et l’équivalence chargement/import; les parcours métier complets (œufs, ventes, santé, stocks) restent à valider sur un appareil Preview.
