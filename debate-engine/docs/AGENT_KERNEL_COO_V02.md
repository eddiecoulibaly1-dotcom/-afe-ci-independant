# AFE-CI COO — noyau agentique V0.2 (Preview seulement)

Portage natif TypeScript des principes du prototype basé sur OpenAI Agents SDK Python : frontière de confiance, spécialisation, résultats structurés et garde déterministe. Pas de changement de fournisseur, de schéma Supabase, ni d'habilitation. Ce portage ne lance pas le SDK Python en production et ne crée pas de nouveaux agents en base.

- Les identifiants des directions existantes déterminent les instructions spécialisées sans changer les droits.
- Le planificateur et les agents de délibération utilisent la politique commune.
- Dans les deux chemins du worker, rejet des sorties malformées et des identifiants de tâches inconnus, dupliqués ou omis AVANT délibération, enregistrement de livrables ou revue. Une validation ne peut pas être ajoutée par le modèle.
- Les mécanismes existants de lecture, lease, validation humaine, revue indépendante et synchronisation atomique restent inchangés.
- Les contrôles sont structurels; ils ne certifient pas l'exactitude du contenu ni l'authenticité d'un document. Les preuves externes et tests de vraies missions restent à valider sur une base Preview isolée. Aucun appel payant nécessaire aux tests ciblés.
