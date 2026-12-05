# Ferme & Boutique — âge des lots

## Données
- `date` reste la date de mise en lot / achat.
- `hatchDate` est la date réelle d’éclosion, facultative et indépendante.
- Migration locale additive version 2 : les lots existants conservent leurs champs; `hatchDate` vide signifie âge inconnu, jamais une date déduite de l’arrivée ou de l’âge estimé.
- Les exports JSON incluent les nouveaux champs; l’import conserve les anciens exports en ajoutant les valeurs manquantes.

## Calcul
Le calcul compare des dates calendaires ISO (UTC uniquement pour arithmétique de dates), et non des durées de 24 heures. L’affichage est en jours et en semaines + jours. Date invalide/future = signalée; date absente = âge inconnu. Recalcul au chargement et à minuit local.

## Tests
Exécuter `node --test tests/lot-age.test.mjs` avec Node.js 20+.
La suite vérifie le calcul, les dates invalides/futures, l’absence de date et la migration additive par assertions sur le prototype.

## Limites à vérifier avant usage opérationnel
Les flux de stock/œufs/mortalité et l’import JSON nécessitent encore une campagne de tests fonctionnels complète. Le prototype utilise encore un stockage local par navigateur; aucune synchronisation multi-appareils n’est fournie. Les dates d’éclosion historiques doivent être saisies par un opérateur à partir d’une source fiable.
