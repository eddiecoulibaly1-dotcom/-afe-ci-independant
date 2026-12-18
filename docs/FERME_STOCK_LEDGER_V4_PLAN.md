# Ferme & Boutique — registre alimentaire v6 : état réel et critères de clôture

## Périmètre

Ce document concerne exclusivement le prototype racine `index.html`, les tests sous `tests/` et le registre local. Il ne modifie ni COO ni Debate Engine, ni Supabase, ni les paramètres Vercel.

## État validé sur la branche de travail

Le schéma applicatif est actuellement `schemaVersion = 6`. `feedMovements` est la source de vérité du stock : les écrans Aliments, les listes de sélection, le tableau de bord, les alertes et les contrôles de consommation lisent le solde calculé en grammes entiers à partir des mouvements entrants et sortants.

La migration additive v6 :
- préserve les mouvements historiques ;
- crée une ouverture v5 uniquement pour les anciens aliments sans mouvement ;
- ajoute, une seule fois, un mouvement de réconciliation pour aligner le registre sur le solde historique connu ;
- ne reconstitue pas artificiellement les anciennes consommations ;
- ne relance pas la réconciliation pour les données déjà en v6 ;
- recalcule `feeds.qty` comme projection de compatibilité à partir du journal.

Les écritures métier passent désormais par `recordFeedMovement`. Le stock projeté est mis à jour uniquement après l'ajout du mouvement. Les formulaires de réception et de consommation portent chacun une clé d'opération persistée localement ; le même identifiant rejoué avec le même contenu renvoie le mouvement existant sans nouvel effet. La réutilisation de cette clé avec un contenu ou un lot différent est refusée. Les mouvements de consommation conservent leur `lotId`.

## Modèle des mouvements

Chaque mouvement contient :
- `id` : identifiant du mouvement ;
- `feedId` : référence à un aliment ;
- `kind` : `opening`, `receipt`, `consumption`, `adjustment` ou `reconciliation` ;
- `quantityGrams` : entier sûr strictement positif ;
- `direction` : `in` ou `out` ;
- `occurredOn` : date civile `YYYY-MM-DD` ;
- `lotId` : référence facultative pour une consommation ;
- `reason` : motif facultatif, requis pour les ajustements ;
- `operationId` : clé facultative d'idempotence des formulaires ;
- `source` et `createdAt` : provenance et horodatage technique.

Le solde est la somme des entrées moins les sorties, calculée en grammes. Un mouvement mal formé ou un solde négatif rend le stock indisponible ; il n'est pas masqué par la valeur historique.

## Étapes terminées

1. **Source de vérité** : solde dérivé de `feedMovements`, migration v6 additive et tests de réconciliation répétée.
2. **Écritures directes** : les formulaires métier ne modifient plus directement `feeds.qty`. Les seules affectations restantes sont la projection après ajout d'un mouvement et la projection issue de la migration.
3. **Idempotence** : les réceptions et consommations utilisent une clé persistée par formulaire ; le même payload rejoué ne crée pas de mouvement ni de débit supplémentaire.
4. **Migrations répétées** : tests couvrant les schémas v2 à v6, répétition sans mouvement ajouté, identifiants déterministes d'ouverture et conservation des clés d'idempotence et des références de lots.
5. **Commandes, réservations et ventes** : les états Confirmée/En préparation/Prête réservent le stock; la livraison n'est possible qu'à partir de Prête, déduit le stock une seule fois et fait de la commande livrée l'enregistrement de vente. Les ventes livrées et montants réglés sont synthétisés sans créer une seconde recette financière. Les commandes réservées/livrées ne peuvent pas être supprimées; le stock produit ne peut pas être abaissé sous les réservations.
6. **Mortalité et effectifs** : les décès exigent un lot identifié par ID, un effectif actuel entier valide et un nombre strictement positif n'excédant pas cet effectif. Les événements sanitaires non mortels ne changent pas l'effectif; le tableau de bord signale les totaux invalides/overflow.
7. **Export/import des anciennes sauvegardes** : import des versions historiques sans `feedMovements` ou collections facultatives; validation des mouvements v5/v6; rejet des versions futures et structures invalides; roundtrip v6 préservant commandes, finances, opérations idempotentes, références de lots et métadonnées.
8. **Mobile et hors ligne — recette automatisée** : règles CSS dédiées aux écrans étroits (480 px et 360 px), cibles tactiles de 44 px, navigation horizontale; manifeste PWA et icônes conservés; service worker limité au shell Ferme (racine, index, manifeste, icônes), cache réseau avec repli hors ligne, sans interception de `/coo`, `/lab` ou d'API; indicateur d'état réseau et de disponibilité du cache.

## Vérifications

- CI push et CI Pull Request exécutées sur la branche dédiée.
- Tests couvrant calcul du solde signé, mouvements mal formés, migration v6, répétition de migration, projection de compatibilité, idempotence des réceptions/consommations, conflit de clé et conservation du lot.
- Dernier résultat de test : 105 tests réussis, 0 échec sur le commit validé de l'étape 8.
- Preview Vercel uniquement ; aucun déploiement Production demandé.

## Étapes restantes, dans l'ordre



## Limites

La recette mobile/hors ligne automatisée est verte, mais le test physique sur téléphone Android (ouverture de la Preview, attente de « Cache hors ligne prêt », activation du mode avion, rechargement et vérification des données locales) n'a pas été exécuté depuis cet environnement. La CI verte et une Preview READY ne prouvent pas cette recette utilisateur complète. Les clés d'idempotence sont locales au navigateur et sont conservées avec les mouvements ; une restauration de sauvegarde doit donc être testée séparément. Les ventes sont dérivées des commandes livrées; les écritures du journal financier restent manuelles pour éviter un double comptage. Les mouvements de mortalité restent dans le journal Santé et mettent à jour l'effectif du lot identifié; les événements non mortels n'altèrent pas le stock d'animaux. Les anciennes sauvegardes sans journal alimentaire sont migrées depuis le dernier solde historique disponible; les données mal formées ou les versions futures sont refusées plutôt que tronquées. Pour la recette manuelle, ouvrir la Preview sur Android en ligne, attendre l'indicateur « Cache hors ligne prêt », activer le mode avion, recharger la page et vérifier les modules et données de test, puis rétablir le réseau. Le stockage reste local; aucune synchronisation distante n'existe. Un remboursement ne restaure pas automatiquement le stock physique : le retour doit être vérifié et ajusté. Aucune base distante, donnée utilisateur, clé secrète, paiement ou environnement Production n'est modifié par ce lot.
