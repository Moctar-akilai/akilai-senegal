-- ============================================================
-- Migration 014 — Renommage des plans (grille réelle)
-- AkilAI Sénégal
--
-- RECONSTITUÉE le 8 décembre 2026 à partir de
-- supabase_migrations.schema_migrations (version 20260903092134) : ce fichier
-- manquait dans le dépôt alors que la migration a été appliquée en prod.
-- Déjà appliquée : ne pas la rejouer.
-- ============================================================

-- Les noms de plans (Starter/Business/Premium) étaient des placeholders
-- inventés lors de la création de parametres_compte.plan (migration_009) :
-- ils ne correspondent pas à la vraie grille tarifaire (Essentiel/
-- Croissance/Pro). Contrainte retirée avant la migration des données
-- (tier par tier, sans perte d'information), puis reposée avec les vrais
-- noms.
alter table public.parametres_compte
  drop constraint parametres_compte_plan_check;

update public.parametres_compte
  set plan = case plan
    when 'Starter' then 'Essentiel'
    when 'Business' then 'Croissance'
    when 'Premium' then 'Pro'
    else plan
  end;

alter table public.parametres_compte
  alter column plan set default 'Essentiel';

alter table public.parametres_compte
  add constraint parametres_compte_plan_check
    check (plan = ANY (ARRAY['Essentiel'::text, 'Croissance'::text, 'Pro'::text]));
