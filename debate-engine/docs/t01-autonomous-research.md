# Recette T01 — Recherche documentaire autonome

## Périmètre du lot 1
- Connecteur WDI Banque mondiale sans clé : sélection déterministe des indicateurs selon la question et le pays reconnu (Côte d’Ivoire, Sénégal, Ghana, Bénin, France). Une requête par débat, bornée à 7 secondes et 512 Ko, sans redirection.
- Les modèles OpenAI et Gemini restent les moteurs d'analyse, sans outils web supplémentaires. Aucun secret, service payant ou paramètre Vercel ajouté. Le flux de prix avicoles configuré ne constitue pas une recherche web générale.
- Le dossier contient la valeur observée, l'indicateur, l'année, l'unité, une URL officielle de vérification et la date de collecte. Les textes libres retournés par le fournisseur ne sont pas injectés. La date de collecte n'est pas la date de publication.
- Une preuve `supported` exige une correspondance exacte entre l'énoncé canonique et son URL dans le dossier serveur. La source unique n'est pas un recoupement. Le dossier est conservé dans le JSON de la proposition, partagé avec les trois agents, et présenté dans le résultat du débat progressif.
- Pas de recherche de pages arbitraires, PDF, relevés ministériels ou recherche générale au premier lot. Les requêtes ambiguës ou hors couverture sont signalées. Les chiffres historiques ne sont pas des prévisions 2030.

## Sujet à copier, sans données fournies

La politique économique de la Côte d’Ivoire permet-elle d’assurer une croissance durable, inclusive et suffisamment créatrice d’emplois à l’horizon 2030 ? Analyse le PIB, la croissance réelle, la dette publique, la pression fiscale, le coût de la vie, l’industrialisation, l’emploi des jeunes, la compétitivité et la redistribution. Recherche toi-même les données publiques et cite les observations vérifiables avec période, unité et source. Distingue les données observées, estimations, projections et lacunes; ne me demande aucun chiffre disponible dans les sources publiques. Confronte les arguments, et propose un verdict indépendant et des recommandations.

## Critères
1. En Preview du SHA exact, exécuter ce sujet sans contexte chiffré fourni.
2. Dossier visible, au moins une observation réelle récupérée et URL officielle consultable; contrôler en ouvrant la source indépendamment (pays, série, année, valeur, unité).
3. Vérifier que les trois agents reçoivent le dossier; les références inventées et les assertions altérées restent non vérifiées.
4. Les lacunes (dette centrale vs publique globale, fiscalité, emploi informel, compétitivité, données anciennes, source non recoupée) sont explicitement signalées.
5. En cas d'échec réseau, aucune valeur ne doit être inventée. Les tests injectent des réponses fictives, pas des données économiques réelles.
6. Trois tours et arbitrage sans prétendre à une certitude économique si les données nécessaires manquent. Le moteur de comparaison financière existant n'est pas modifié par ce lot.
7. Vérifier non-régression CI et correspondance du commit Vercel. Aucun test en Production.

La recette fonctionnelle live reste à exécuter sur une Preview prête avec accès réseau et session autorisée. Les tests unitaires ne remplacent pas cette recette.
