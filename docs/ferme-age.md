# Compteur d’âge des lots — AFE-CI Ferme & Boutique

- La date réelle d’éclosion (`hatchDate`) est indépendante de la date d’arrivée/achat (`date`) et de l’ancien champ historique `age`.
- Les lots historiques sans `hatchDate` restent « Non renseigné » : aucune date n’est déduite.
- Les dates sont interprétées en calendrier local, validées strictement, et une date future ou invalide est signalée sans calcul.
- L’âge est calculé en jours calendaires, puis présenté en semaines + jours. L’affichage se rafraîchit au chargement, au changement de date locale et au retour de visibilité/focus.
- La migration locale est additive et versionnée en `schemaVersion: 3`. Un normaliseur unique est utilisé au chargement local et à l’import JSON; il conserve les champs connus/personnalisés, sécurise les collections malformées et ajoute `hatchDate: ''` sans inférer la date d’éclosion.
- La mortalité exige un lot sélectionné et un nombre entier strictement positif qui ne dépasse pas l’effectif disponible. Le refus ne modifie ni l’effectif ni le journal de santé.
- Les tests Node couvrent le calcul d’âge, les dates calendaires, les années bissextiles, les invariants de migration, l’import, les règles de mortalité, la consommation d’aliments (NaN/Infini/stock insuffisant) et les quantités d’œufs entiers.
- La consommation d’aliment valide désormais un nombre fini strictement positif avant de décrémenter le stock; le journal n’est écrit qu’après validation. La collecte d’œufs refuse les quantités non entières, négatives ou non sûres.
- Limites : les données restent locales au navigateur; aucune synchronisation multi-appareils n’est fournie. Les parcours métier complets (œufs, ventes, santé, stocks) doivent encore être validés manuellement sur un appareil Preview.
