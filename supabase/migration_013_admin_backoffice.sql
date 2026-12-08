-- ============================================================
-- Migration 013 — Backoffice admin
-- AkilAI Sénégal
--
-- RECONSTITUÉE le 8 décembre 2026 à partir de
-- supabase_migrations.schema_migrations (version 20260902231259) : ce fichier
-- manquait dans le dépôt alors que la migration a été appliquée en prod.
-- Déjà appliquée : ne pas la rejouer.
-- ============================================================

alter table public.profils
  add column est_admin boolean not null default false,
  add column notes text;

comment on column public.profils.est_admin is
  'Accès au backoffice admin (/admin/*) — vérifié par le middleware. Jamais modifiable depuis le dashboard client.';
comment on column public.profils.notes is
  'Notes internes libres sur ce gestionnaire, éditables et visibles uniquement depuis le backoffice admin (onglet "Notes admin" de la fiche client).';

update public.profils
  set est_admin = true
  where id = '26e63c82-5b7b-427d-99d2-c1ee71656dd1';

alter table public.tickets
  add column lu_par_gestionnaire boolean not null default true;

comment on column public.tickets.lu_par_gestionnaire is
  'Passe à false quand un message support est ajouté (voir /api/admin/write, action ticket.addMessageSupport), repasse à true dès que le gestionnaire consulte la fiche ticket côté client (/dashboard/tickets/[id]).';
