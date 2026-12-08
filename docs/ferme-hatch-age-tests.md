# Tests de régression — âge des lots

Exécuter avec Node.js 18 ou plus récent :

```sh
node --test tests/ferme-hatch-age.test.cjs
```

Le test lit les helpers directement dans `index.html` afin de vérifier le code réellement livré, sans dupliquer leur implémentation. Il couvre les dates calendaires impossibles (dont les années bissextiles), le calcul en jours et semaines + jours, les dates manquantes/invalides/futures, l'usage des champs locaux plutôt que `toISOString()`, et les invariants essentiels de la migration versionnée : conservation des propriétés existantes, ajout d'une date d'éclosion vide aux lots historiques et absence de conversion automatique de la date d'arrivée.

Limites : ce test Node ne remplace pas les essais manuels dans un navigateur mobile, ni un test complet d'export/import avec de vraies sauvegardes. La migration s'effectue uniquement dans le stockage local du navigateur. Ne pas utiliser de données de production pendant les essais.
