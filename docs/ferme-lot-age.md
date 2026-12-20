# Âge des lots — date réelle d’éclosion

- `hatchDate` est un champ facultatif distinct de `date` (arrivée/achat).
- L’âge est calculé à partir de `hatchDate` et de la date civile locale; aucune inférence depuis l’arrivée ou l’âge déclaré à l’achat.
- Les lots historiques sans date affichent « Âge inconnu ».
- Les dates ISO impossibles/non canoniques et les dates futures sont refusées.
- La migration locale est additive : elle préserve les champs historiques et ajoute `hatchDate: ''` ainsi que `schemaVersion: 2`. L’import applique la même normalisation; l’export JSON conserve les champs.
- L’interface recalcule au chargement, au retour dans l’onglet et au changement du jour local (contrôle toutes les 30 secondes).
- Cette version ne synchronise pas l’âge dans Supabase. La recette hors ligne et Android doit rester sur une Preview isolée.
- Tests : `node --test tests/lot-age.test.cjs`.
