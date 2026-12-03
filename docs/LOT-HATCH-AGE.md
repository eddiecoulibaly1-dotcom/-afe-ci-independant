# AFE-CI Ferme & Boutique — âge des lots

La date `hatchDate` est la date réelle d’éclosion, distincte de `date` (arrivée/achat). Les lots historiques sans date d’éclosion restent sans date : aucune date n’est déduite de l’arrivée ni de l’âge à l’arrivée.

## Tests

Exécuter `node --test tests/lot-age.test.cjs` avec Node.js. Les tests couvrent les dates civiles locales, les dates impossibles/futures, le calcul en jours et semaines + jours et le passage d’heure.

## Données et limites

La migration locale version 2 est additive : elle initialise `hatchDate: ''` pour les lots historiques et conserve les autres propriétés. L’export conserve le JSON plat avec `_schemaVersion`; l’import accepte les anciennes sauvegardes sans version. La restauration remplace le jeu local après confirmation. Le prototype reste basé sur localStorage et n’offre pas de synchronisation transactionnelle multi-appareils.
