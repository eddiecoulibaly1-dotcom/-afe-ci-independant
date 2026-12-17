# Ferme & Boutique — plan du registre alimentaire v5

## Objectif

Remplacer les modifications directes et dispersées de `feeds.qty` par un journal append-only de mouvements, sans perdre les sauvegardes historiques ni recalculer artificiellement le passé.

## Périmètre

Ce lot concerne exclusivement le prototype racine `index.html`, ses tests sous `tests/` et cette documentation. Il ne modifie ni COO ni Debate Engine, ni Supabase, ni les paramètres Vercel.

## Modèle proposé

Ajouter `feedMovements: []` à l'état local et incrémenter le schéma de sauvegarde vers v5.

Chaque mouvement contient :
- `id` : identifiant unique validé (UUID ou identifiant opaque limité à [A-Za-z0-9_-]) ;
- `feedId` : référence à un aliment existant ;
- `kind` : `opening`, `receipt`, `consumption` ou `adjustment` ;
- `quantityGrams` : entier strictement positif en grammes ;
- `occurredOn` : date civile locale ISO `YYYY-MM-DD`, validée sans conversion UTC ;
- `lotId` : référence facultative au lot d'élevage ;
- `reason` : motif obligatoire pour les ajustements ;
- `source` : origine technique (`migration-v5`, `manual`, `consumption-form`) ;
- `createdAt` : horodatage ISO de création, distinct de la date métier.

Les entrées augmentent le solde ; les consommations le diminuent. Un ajustement est signé via un champ `direction` (`in` ou `out`) et exige un motif. Le solde est la somme déterministe des mouvements, en grammes, puis affiché en kg.

## Migration additive et rétrocompatibilité

1. Si `feedMovements` existe et est valide, ne pas recréer d'ouverture.
2. Pour chaque aliment historique sans mouvement, créer exactement un mouvement `opening` égal au stock courant observé au moment de la migration.
3. Ne pas reconstituer les consommations antérieures à partir de `consumptions` : leur historique peut être incomplet ou déjà reflété dans `feeds.qty`. Cela créerait un double débit.
4. Marquer la migration avec une version et un identifiant stable ; la relancer doit être idempotent.
5. Conserver `feeds.qty` comme champ de compatibilité dans les exports v1-v3. Pour les exports v5, l'écrire comme projection du journal.
6. À l'import, accepter les anciens schémas, valider intégralement le journal v5, vérifier les références et les doublons, puis remplacer l'état seulement après validation complète.
7. Ne jamais supprimer ni réécrire les mouvements existants lors d'une migration.

## Invariants

- Toutes les quantités sont des entiers sûrs en grammes, strictement positifs.
- Aucun mouvement ne référence un aliment ou un lot inexistant.
- Aucun solde ne peut devenir négatif.
- Une consommation est atomique : validation du solde, ajout du mouvement et mise à jour de la projection dans une seule opération locale.
- Un ajustement exige un motif non vide.
- Un identifiant de mouvement ne peut apparaître qu'une fois.
- Une date métier invalide ou future est rejetée selon la règle retenue pour les formulaires ; aucun passage par `toISOString().slice(0,10)` pour les dates civiles locales.

## Plan de tests

- Migration v3 -> v5 avec stock positif, nul et décimal en kg.
- Migration répétée : aucun mouvement d'ouverture dupliqué.
- Import v1-v3 : mêmes effectifs, stocks et données métier après restauration.
- Import v5 : référence inconnue, identifiant dupliqué, quantité non entière et solde négatif rejetés sans mutation.
- Réception : solde augmenté exactement.
- Consommation : solde diminué ; dépassement refusé sans écriture.
- Ajustement entrant/sortant : motif obligatoire et calcul exact.
- Export puis import : projection du stock identique.
- Deux soumissions répétées avec le même identifiant : une seule écriture.

## Limites et séquencement

Cette PR ne déploie pas le registre et ne modifie aucune donnée utilisateur. L'implémentation doit être livrée dans un lot séparé avec tests automatisés avant activation. Les anciennes consommations sans référence fiable au stock initial restent historiques et ne doivent pas être additionnées une seconde fois. La recette mobile et hors ligne doit être exécutée sur Preview uniquement.
