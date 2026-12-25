-- ============================================================================
-- Migration 070 : identité de l'entreprise (nom + logo) et dossiers de la
-- médiathèque.
-- - profils_entreprise.nom_entreprise (120 caractères), logo_chemin (bucket
--   privé « logos-entreprise », PNG 256 × 256 normalisé par le serveur),
--   logo_maj_le ;
-- - medias_dossiers : dossiers et sous-dossiers de la médiathèque (lecture de
--   ses lignes par le client, écritures serveur), medias_publication.dossier_id ;
-- - compte de démonstration meta-review : app_metadata.compte_examen = true
--   (réglé côté serveur seulement) pour lui garder l'accueil et la barre
--   latérale d'avant.
-- ============================================================================

alter table public.profils_entreprise
  add column if not exists nom_entreprise text,
  add column if not exists logo_chemin text,
  add column if not exists logo_maj_le timestamptz;

alter table public.profils_entreprise drop constraint if exists profils_entreprise_nom_entreprise_longueur;
alter table public.profils_entreprise add constraint profils_entreprise_nom_entreprise_longueur
  check (nom_entreprise is null or char_length(nom_entreprise) between 1 and 120);

comment on column public.profils_entreprise.nom_entreprise is 'Nom affiché en haut de la barre latérale ; null = nom du profil.';
comment on column public.profils_entreprise.logo_chemin is 'Logo (bucket logos-entreprise, PNG 256 × 256) ; null = initiales sur fond Bleu Akilai.';

-- Bucket privé : aucune policy client, lu par URL signée créée côté serveur.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos-entreprise', 'logos-entreprise', false, 524288, array['image/png'])
on conflict (id) do update set public = false, file_size_limit = 524288, allowed_mime_types = array['image/png'];

-- Dossiers de la médiathèque.
create table if not exists public.medias_dossiers (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  parent_id uuid references public.medias_dossiers(id) on delete restrict,
  nom text not null check (char_length(btrim(nom)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists medias_dossiers_gestionnaire_idx on public.medias_dossiers (gestionnaire_id, parent_id);
create unique index if not exists medias_dossiers_nom_unique
  on public.medias_dossiers (gestionnaire_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(nom)));

alter table public.medias_dossiers enable row level security;
revoke all on public.medias_dossiers from anon, authenticated;
grant select on public.medias_dossiers to authenticated;
grant all on public.medias_dossiers to service_role;
drop policy if exists "medias_dossiers lecture du gestionnaire" on public.medias_dossiers;
create policy "medias_dossiers lecture du gestionnaire" on public.medias_dossiers
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

alter table public.medias_publication
  add column if not exists dossier_id uuid references public.medias_dossiers(id) on delete set null;
create index if not exists medias_publication_dossier_idx on public.medias_publication (gestionnaire_id, dossier_id);

-- Compte de démonstration meta-review : mêmes écrans qu'avant.
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"compte_examen": true}'::jsonb
where email = 'meta-review@akilai.sn';
