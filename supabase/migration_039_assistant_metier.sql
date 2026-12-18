-- ============================================================================
-- Migration 039 : assistant pré-configuré par métier (refonte, étape 3).
--
-- Les modèles de métier sont du code versionné (src/lib/metiers/) : rien à
-- stocker pour eux. Sur l'assistant (automatisations) :
--   - metier_code / metier_version / metier_applique_le : dernier modèle de
--     métier appliqué (mêmes codes stables que profils_entreprise.secteur_code),
--     à la création ou par « Appliquer un modèle de métier » (toujours à la
--     demande du client, jamais automatiquement) ;
--   - questions_frequentes : questions fréquentes et leurs réponses
--     ([{ "question": "...", "reponse": "..." }], 30 au plus), données à
--     l'assistant avec ses consignes.
-- Pas de nouvelle table : les droits existants de automatisations
-- s'appliquent (lecture de ses lignes par le client, écritures serveur).
-- ============================================================================

alter table public.automatisations
  add column if not exists metier_code text check (metier_code is null or metier_code in (
    'commerce', 'ecommerce', 'restauration', 'beaute_bien_etre', 'sante', 'immobilier',
    'hotellerie_tourisme', 'education_formation', 'services_professionnels', 'artisanat_btp',
    'agence_marketing', 'evenementiel', 'transport_logistique', 'association_ong', 'autre')),
  add column if not exists metier_version integer,
  add column if not exists metier_applique_le timestamptz,
  add column if not exists questions_frequentes jsonb not null default '[]'::jsonb
    check (jsonb_typeof(questions_frequentes) = 'array' and jsonb_array_length(questions_frequentes) <= 30);

comment on column public.automatisations.metier_code is 'Dernier modèle de métier appliqué (code stable du secteur, src/lib/metiers/).';
comment on column public.automatisations.questions_frequentes is 'Questions fréquentes et réponses données à l''assistant : [{question, reponse}], 30 au plus.';
