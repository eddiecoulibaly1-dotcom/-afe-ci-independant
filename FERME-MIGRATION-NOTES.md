# Ferme & Boutique — migration des dates d'éclosion

Le schéma 6 conserve les deux clés historiques `birthDate` et `hatchDate`. L'interface continue d'utiliser `birthDate`; lors de l'import ou de la migration, une valeur existante est recopiée vers la clé absente. La date d'arrivée/achat (`date`) n'est jamais utilisée pour déduire l'éclosion. Les deux champs sont conservés pour les exports rétrocompatibles. Les lots sans date restent sans date.

Test autonome sans accès réseau ni base distante :

```sh
node ferme-core.compat.test.cjs
```

Cette vérification couvre les deux sens de compatibilité, les lots historiques sans date, l'idempotence de migration et les statuts du calcul d'âge. Elle ne remplace pas encore les tests navigateur, mobile, service worker et les invariants complets de stocks/effectifs.
