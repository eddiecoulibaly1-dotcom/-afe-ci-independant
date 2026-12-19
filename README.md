# AFE-CI Indépendant — prototype initial

Cette application est indépendante de Lovable. Elle fonctionne dans un navigateur moderne et conserve ses données dans le stockage local du navigateur sur cet appareil.

## Inclus
- Boutique avec produits et prix modifiables
- Commandes, statut de préparation et statut de paiement manuel
- Lots et effectifs d'élevage
- Stocks d'aliments et saisie de consommation
- Incidents de santé et mortalité
- Recettes et dépenses
- Tableau de bord et alertes simples
- Export/import JSON pour sauvegarder et restaurer

## Limites à connaître
Ce prototype ne synchronise pas les données entre plusieurs téléphones et ne contient pas encore de base de données en ligne, de comptes utilisateurs, de contrôle d'accès ou de paiement Mobile Money automatique. Avant l'usage commercial, il faudra ajouter un backend sécurisé et tester les flux.

## Démarrage
Ouvrir `index.html` dans un navigateur. Pour publier en HTTPS, le dossier peut ensuite être placé sur un hébergement statique tel que GitHub Pages. L'hébergement public ne rend pas les données locales partagées.


## Suivi de l’âge réel des lots

Le module isolé `farm-age.js` fournit un calcul d’âge depuis une date d’éclosion explicite au format `YYYY-MM-DD`. Il valide les dates calendaires, refuse les dates futures, calcule jours et semaines + jours, et utilise les composantes locales du calendrier pour éviter les décalages UTC. Il ne réinterprète jamais la date d’arrivée/achat comme date d’éclosion. Les lots anciens sans date doivent rester « âge indisponible » jusqu’à saisie métier explicite.

**État d’intégration :** module ajouté sur la branche de fonctionnalité; son branchement dans le formulaire et les vues Lots reste à réaliser après vérification du schéma exact du prototype. Aucune migration automatique des dates historiques n’est autorisée.

## Âge des lots — date réelle d’éclosion

La date d’arrivée / mise en lot et la date d’éclosion sont deux champs distincts. L’âge est calculé uniquement depuis `hatchDate`; les anciennes données ne sont jamais converties automatiquement depuis `date` ou `age`, car ces valeurs ne prouvent pas l’éclosion. Les lots historiques sans date d’éclosion affichent « Âge indisponible — date d’éclosion à renseigner ».

La migration locale est additive (schéma 2) : elle conserve les champs existants et ajoute `hatchDate: ""` aux lots anciens. L’import JSON passe par la même normalisation; les exports conservent le champ de version. Le calcul utilise des dates calendrier locales, refuse les dates impossibles et futures, et l’affichage est recalculé au chargement, au retour sur l’onglet et après minuit local.

Tests ciblés : `node --test tests/farm-age.test.cjs tests/farm-migration.test.cjs`. La migration reste côté navigateur/localStorage; aucun accès à Supabase n’est requis pour ce parcours.
