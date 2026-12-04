# Compteur d’âge des lots — AFE-CI Ferme & Boutique

- La date d’éclosion (hatchDate) est indépendante de la date d’arrivée/achat (date) et de l’ancien champ historique age.
- Les lots existants sans date d’éclosion restent « Non renseigné » : aucune date n’est déduite.
- Les dates sont interprétées en calendrier local, validées strictement, et une date future est signalée sans calcul.
- L’âge est calculé en jours calendaires, puis présenté en semaines + jours. L’affichage se rafraîchit au chargement et au changement de date locale (contrôle périodique).
- Migration locale additive schemaVersion: 2; les champs historiques sont conservés. L’import ancien reste toléré et l’export inclut la version courante.
- Limites : données toujours locales au navigateur; pas de synchronisation multi-appareils. Les tests couvrent le calcul et les cas de dates, mais les parcours métier complets (œufs, ventes, santé, stocks) restent à valider sur un appareil Preview.
