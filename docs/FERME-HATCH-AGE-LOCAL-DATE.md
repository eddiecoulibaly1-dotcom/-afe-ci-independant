# Correctif du compteur d'âge des lots — 14 décembre 2026

Cette branche part de `feature/lot-hatch-age` et ne touche qu'à Ferme & Boutique.

## Changement
- Une fonction commune `localDateKey()` construit les dates calendaires à partir des composantes locales. Elle est utilisée par `today()` et par la fenêtre glissante des collectes d'œufs (7 jours), sans `toISOString()`.
- Les cartes des lots sont recalculées au chargement, au retour sur l'onglet et au retour de focus.
- Un rafraîchissement est programmé au prochain minuit local afin de mettre à jour l'âge sans modifier les données.
- La date d'éclosion reste distincte de la date d'arrivée; un lot sans date d'éclosion garde un âge inconnu.

## Tests
`tests/ferme-age.test.cjs` extrait les fonctions réellement utilisées dans `index.html` et les teste avec l'API Node intégrée `node:test`: date locale, jour bissextile, dates impossibles, date future et date absente.

Exécution locale : `node --test tests/ferme-age.test.cjs`.

## Limites
- Le test automatisé vérifie une frontière UTC dans `America/Los_Angeles` (UTC−8) et `Pacific/Kiritimati` (UTC+14).
- Le rafraîchissement à minuit dépend de la disponibilité de l'onglet; le recalcul au retour de focus couvre le retour depuis un onglet suspendu.
- Aucun champ historique `date` (arrivée/achat) n'est converti en date d'éclosion.
- Aucun changement Supabase, secret, paiement ou configuration Vercel.
