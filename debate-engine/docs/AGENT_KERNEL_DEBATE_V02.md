# AFE-CI Debate Engine — noyau agentique V0.2 (Preview seulement)

Portage natif TypeScript des principes du prototype basé sur OpenAI Agents SDK Python, sans deuxième runtime, changement de fournisseur, de secret, de base, de contrat de réponse ni d'accès à la production.

- Politique de confiance commune appliquée aux trois rôles sur le circuit historique et le circuit durable.
- L'audit déterministe rejette les identifiants de claims dupliqués et les sorties structurellement incohérentes. Les faits ne peuvent pas s'exempter de la preuve via evidenceRequired=false. Une URL déclarée, officielle en apparence, n'est jamais une preuve vérifiée.
- Les affirmations à impact déterminant sans référence suspendent l'arbitrage; des références déclarées mais non contrôlées limitent la recommandation au statut provisoire et à une confiance basse. Le calcul économique existant conserve sa priorité.
- À la reprise, l'audit est recalculé, même si un état antérieur portait un statut de preuve favorable. Les étapes ne sautent ni la Red Team ni les tours précédents. La limite serveur de 1 à 6 tours (3 par défaut) est maintenue.
- La recherche automatisée réellement vérifiée, la récupération du contenu exact, l'association des extraits aux affirmations et la qualification des données doivent encore être intégrées et validées dans le chantier Evidence Intelligence. Ce changement n'effectue aucun appel réseau supplémentaire, ne certifie pas les affirmations, et ne prétend pas lancer le SDK Python au runtime.

## Audit comparatif sans nouvelle dépense

L'audit expose `referenceStatus` (missing, declared_unverified, not_required) sans modifier les statuts historiques ni les règles P0. Une URL déclarée reste bloquante si elle porte un fait à fort impact. Le contrat structurel rejette les claims malformés avant arbitrage. Une preuve ne peut être certifiée que par un futur processus de vérification documentaire indépendant déjà prévu; cette tranche n’ajoute aucun fournisseur ni appel IA.
