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
