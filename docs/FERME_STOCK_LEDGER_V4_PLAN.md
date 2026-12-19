# Ferme & Boutique — registre alimentaire v5 : état réel et critères de clôture

## Périmètre

Ce document concerne exclusivement le prototype racine `index.html`, les tests sous `tests/` et le registre local. Il ne modifie ni COO ni Debate Engine, ni Supabase, ni les paramètres Vercel.

## État constaté sur la branche de travail

Le schéma applicatif est actuellement `schemaVersion = 5`. L'état contient `feedMovements` et la migration crée un mouvement `opening` pour chaque aliment positif qui ne possède encore aucun mouvement. Elle ne reconstruit pas les consommations historiques, afin d'éviter un double débit.

Les parcours actuellement présents dans le prototype comprennent :
- création d'aliment avec mouvement d'ouverture ;
- réception d'aliment via formulaire dédié, enregistrée en entrée avec quantité en grammes, date civile validée et référence facultative ;
- consommation enregistrée en grammes et associée à un lot facultatif ;
- ajustement manuel de quantité avec motif ;
- tests ciblés du formulaire de réception, de la direction entrante et de l'ordre journalisation/projection ;
- validation des quantités et refus des consommations supérieures au stock projeté.

**Limite importante :** le modèle de mouvements est en place, mais les contrôles actuels ne démontrent pas encore que le solde affiché est recalculé exclusivement depuis le journal dans tous les parcours. Le champ historique `feeds.qty` demeure modifié directement par plusieurs opérations. Il s'agit encore d'une projection de compatibilité, pas d'une source de vérité entièrement imposée.

## Modèle cible

Chaque mouvement contient :
- `id` : identifiant unique limité à [A-Za-z0-9_-] ;
- `feedId` : référence à un aliment existant ;
- `kind` : `opening`, `receipt`, `consumption` ou `adjustment` ;
- `quantityGrams` : entier sûr strictement positif ;
- `direction` : `in` ou `out` ;
- `occurredOn` : date civile locale ISO `YYYY-MM-DD` ;
- `lotId` : référence facultative au lot ;
- `reason` : obligatoire pour un ajustement ;
- `source` et `createdAt` : provenance et horodatage technique.

Le solde cible est la somme déterministe des entrées moins les sorties, calculée en grammes. Aucun solde négatif n'est permis.

## Migration et rétrocompatibilité

1. Ne jamais recréer une ouverture si l'aliment possède déjà un mouvement.
2. Pour un aliment historique sans mouvement, créer au plus une ouverture correspondant au stock observé au moment de la migration.
3. Ne pas reconstituer les consommations anciennes depuis `consumptions` : leur historique peut déjà être reflété dans `feeds.qty`.
4. Préserver les mouvements existants et les collections métier historiques.
5. Accepter les sauvegardes historiques seulement après validation complète des collections.
6. Refuser les références inconnues, identifiants dupliqués, quantités non entières et soldes négatifs avant toute mutation.
7. Garder `feeds.qty` comme projection rétrocompatible jusqu'à la migration complète des lecteurs/écrivains.

## Invariants de clôture obligatoires

- Les réceptions augmentent le solde une seule fois.
- Les consommations diminuent le solde une seule fois.
- Les ajustements ont une direction explicite et un motif non vide.
- Les IDs de mouvements sont uniques et les références existent.
- Une répétition d'opération ne crée pas de double mouvement.
- Le solde est dérivé du journal ; aucun chemin ne peut le modifier indépendamment.
- Export/import conserve les mouvements et le solde projeté.
- Une migration répétée ne duplique aucune ouverture.

## Tests requis avant clôture

- Migration v1/v3/v4 vers v5, répétée deux fois.
- Stock historique positif, nul et décimal en kg.
- Réception, consommation, ajustement entrant et sortant.
- Refus d'un stock négatif et d'une consommation excessive sans mutation.
- Idempotence d'une même opération.
- Référence aliment/lot inexistante et ID dupliqué.
- Export puis import rétrocompatible.
- Vérification que tous les écrans lisent le même solde calculé.

## Limites et séquencement

La CI verte et une Preview READY ne prouvent pas la recette utilisateur complète. La migration est locale au navigateur ; aucune donnée utilisateur ni base distante n'est modifiée par ce lot. Les tests mobiles et hors ligne restent à effectuer sur Preview. Le registre ne doit pas être déclaré terminé tant que le solde dérivé du journal n'est pas la source de vérité de tous les parcours.
