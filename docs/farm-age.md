# Âge des lots — contrat d'intégration (AFE-CI Ferme & Boutique)

- `hatchDate` est la seule source de calcul de l'âge; `date` (arrivée/achat) et `age` (ancienne saisie) ne sont jamais réinterprétés.
- Une date doit être une date calendaire réelle `YYYY-MM-DD`. Les dates futures ou invalides sont signalées; une date absente reste « Âge indisponible ».
- Le calcul travaille sur des numéros de jour UTC construits à partir des composantes locales du calendrier, ce qui évite les journées de 23/25 heures lors des changements d'heure.
- `migrateFarmData` est additive, conserve les champs inconnus et initialise `hatchDate` à une chaîne vide sans modifier les lots historiques.
- Les fonctions ne touchent ni à `localStorage` ni au réseau. L'appelant doit persister la migration après sauvegarde de précaution, et ne doit jamais synchroniser des données de production dans ce chantier.
- L'actualisation à minuit et le branchement dans le formulaire, le tableau et la fiche lot restent à intégrer dans `index.html`; ce commit ne prétend pas les avoir réalisés.
- Tests: `node --test tests/farm-age.test.js`. L'ergonomie mobile et les parcours métiers complets nécessitent des tests navigateur supplémentaires.
