# AFE-CI Ferme & Boutique

Prototype autonome de gestion de la ferme et de la boutique AGRO FERME ELÉLY. L'application fonctionne dans un navigateur moderne et conserve les données métier dans le stockage local de l'appareil.

## Modules disponibles

- Tableau de bord et alertes
- Boutique et catalogue de produits
- Commandes, préparation et paiement manuel
- Lots d'élevage et effectifs
- Aliments, stocks et consommations
- Collecte des œufs
- Santé et mortalité
- Recettes et dépenses
- Export/import JSON

## Dates d'éclosion et âge des sujets

La date réelle d'éclosion (`birthDate`) est distincte de la date de mise en lot/arrivée (`date`). L'âge est calculé à partir de `birthDate` et de la date locale du navigateur, en jours et en semaines + jours.

- Une date absente sur un lot historique reste absente : aucune déduction à partir de la date d'arrivée ou de l'ancien champ `age`.
- Les dates invalides et futures sont signalées et ne produisent pas d'âge.
- La fenêtre de collecte des œufs sur sept jours utilise elle aussi les jours calendaires locaux ; les dates futures et les quantités non entières sont refusées.
- Le calcul utilise des jours calendaires, sans dérive liée aux changements d'heure.
- L'âge est recalculé au chargement, au retour sur l'onglet et après le passage à minuit local.
- Le stockage local est migré de façon additive vers `schemaVersion: 6`.
- Les sauvegardes JSON historiques sans version restent importables ; les champs inconnus sont préservés.

## Tests

Aucune dépendance npm n'est requise :

    node --check ferme-core.js
    node --test tests/*.test.cjs

Le workflow GitHub Actions `AFE-CI Ferme & Boutique CI` vérifie la syntaxe de `ferme-core.js` et `sw.js`, puis exécute les tests de régression `tests/*.test.cjs`. La syntaxe des scripts intégrés à `index.html` n'est pas contrôlée séparément par ce workflow.

## Limites et sécurité

- Les données sont locales à l'appareil et ne sont pas synchronisées entre plusieurs téléphones.
- Le catalogue peut encore être lu depuis la configuration Supabase historique du prototype ; cette évolution n'ajoute aucune écriture Supabase et ne modifie aucune configuration ou donnée distante.
- Le calcul d'âge ne constitue pas une preuve vétérinaire de la date d'éclosion : la date doit être saisie à partir du registre réel de l'élevage.
- Les sauvegardes JSON contiennent des données opérationnelles : conservez-les dans un emplacement privé.
- Les flux de stock, ventes, mortalité et restauration nécessitent encore des tests métier élargis avant un usage commercial multi-utilisateur.

## Démarrage

Ouvrir `index.html` dans un navigateur moderne. Pour installer l'application comme PWA, servir le dossier en HTTPS et vérifier le manifeste. L'hébergement public ne rend pas les données locales partagées.

## Offline / PWA

A same-origin service worker caches the application shell (HTML, core module, manifest and icons) and serves the cached entry page when navigation is offline. Only same-origin GET shell resources are cached; POST requests, Supabase calls and other remote APIs are never intercepted or cached. On the first visit, the app must be opened online over HTTPS (or localhost) once so the shell can be installed in the cache. Bump the shell cache version in `sw.js` when publishing a new incompatible shell.

## DOM, accessibility and mobile

Dynamic lot, product, order, feed, egg, health and finance actions use escaped data attributes rather than interpolated inline JavaScript handlers. Dialog titles are escaped, labels are associated with controls, and opening/closing a dialog manages keyboard focus. Native details elements expose the lot sheet to keyboard users. A full screen-reader and physical-device audit is still required.

## Lot identity for eggs and health events

New egg collections and health/mortality events resolve the selected lot by its stable lot ID, while retaining the lot name as a display snapshot. Historical localStorage entries that contain only a lot name remain readable; no existing record is rewritten or deleted for this optional field.

## Commandes, stock et journal financier

Les nouvelles commandes conservent l'identifiant stable du produit. Le passage à « Livrée » vérifie le stock disponible et déduit la quantité une seule fois. Le passage à « Payé » inscrit une recette unique ; un remboursement ultérieur inscrit une dépense liée à la commande. Les transitions terminales sont protégées contre les réécritures accidentelles.

Limites : les anciennes commandes sans identifiant produit ne peuvent être livrées automatiquement que si leur nom correspond à un seul produit. Les commandes déjà marquées « Livrée » avant cette protection ne sont pas rétroactivement déduites du stock. La gestion du retour physique d'un produit après remboursement reste à ajouter.

## Migration historique v3 et schéma courant v6

The additive v3 migration initializes optional `productId` on historical orders and `lotId` on historical egg/health records to an empty string while preserving the original product/lot display names and all unknown extension fields. Existing records are not deleted or reinterpreted; old backups remain importable. The current persisted schema is version 6.

When local storage contains malformed or newer-version data, mutation dialogs are blocked and the original raw JSON can still be exported without parsing. A compatible import or an explicit user-confirmed reset is required before writes resume.

## Prévisions de trésorerie et ventes à crédit

Les ventes partiellement encaissées conservent leur solde dans le journal financier (saleTotal / balanceDue). Ce solde alimente les créances clients. Une date facultative expectedPaymentDate permet de l'inclure dans les encaissements prévus lorsqu'elle tombe dans l'horizon demandé. Sans date prévue valide, la créance reste visible mais n'est pas supposée encaissée. Les sauvegardes antérieures sans ce champ restent compatibles : il est facultatif et aucune date n'est déduite automatiquement.
