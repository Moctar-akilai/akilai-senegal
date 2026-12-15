-- ============================================================================
-- Migration 033 — Phase 2a : module de publication (cœur commun, connecteurs
-- en simulation).
--
-- 1. Modules à la carte : parametres_compte.modules_actifs (réglé depuis le
--    backoffice), validation_publication (réglage du client, vraie par
--    défaut), publication_simulation (backoffice) ; profils.compte_test.
--    Les colonnes réglées par le backoffice sont protégées par le
--    déclencheur proteger_colonnes_sensibles.
-- 2. medias_publication : bibliothèque de médias (original + formats
--    déclinés, étiquettes, origine, dimensions, durée).
-- 3. publications, publication_versions (une par réseau),
--    publication_validations (historique du circuit de validation),
--    publication_statistiques (relevés par version).
-- 4. Bucket privé « medias-publication » (50 Mo, photos et vidéos) et
--    lecture par le propriétaire.
-- 5. Notifications : publication_a_valider, publication_validee,
--    publication_refusee, publication_echec, publication_a_confirmer,
--    publication_publiee.
-- 6. publications_a_traiter() et job pg_cron « akilai-publications »
--    (chaque minute, seulement s'il y a du travail).
--
-- Droits (règle 1 de CLAUDE.md) : le client lit ses lignes (SELECT +
-- policy) ; toutes les écritures passent par le serveur (service_role).
-- ============================================================================

-- 1. Modules et réglages ------------------------------------------------------
alter table public.parametres_compte
  add column if not exists modules_actifs text[] not null default '{}'::text[]
    check (modules_actifs <@ array['publication']::text[]),
  add column if not exists validation_publication boolean not null default true,
  add column if not exists publication_simulation boolean not null default false;
comment on column public.parametres_compte.modules_actifs is
  'Modules à la carte activés pour le compte (backoffice). Un module absent n''apparaît pas dans le dashboard.';
comment on column public.parametres_compte.validation_publication is
  'Validation post par post obligatoire avant publication (vrai par défaut, règle de conformité).';
comment on column public.parametres_compte.publication_simulation is
  'Connecteurs de publication en simulation (backoffice, comptes admin et de test seulement).';

alter table public.profils
  add column if not exists compte_test boolean not null default false;
comment on column public.profils.compte_test is
  'Compte de test interne (backoffice) : seul un compte admin ou de test peut utiliser la simulation de publication.';

-- Colonnes réglées par le backoffice : interdites au client.
drop trigger if exists proteger_colonnes_parametres_compte on public.parametres_compte;
create trigger proteger_colonnes_parametres_compte
  before insert or update on public.parametres_compte
  for each row execute function public.proteger_colonnes_sensibles(
    'insert_interdit', 'gestionnaire_id', 'plan', 'limite_assistants',
    'whatsapp_waba_id', 'whatsapp_phone_number_id', 'whatsapp_mode_connexion',
    'modules_actifs', 'publication_simulation');

drop trigger if exists proteger_colonnes_profils on public.profils;
create trigger proteger_colonnes_profils
  before insert or update on public.profils
  for each row execute function public.proteger_colonnes_sensibles(
    'insert_interdit', 'id', 'est_admin', 'notes', 'created_at', 'compte_test');

-- 2. Bibliothèque de médias ---------------------------------------------------
create table if not exists public.medias_publication (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  type text not null check (type in ('image', 'video')),
  statut text not null default 'en_attente' check (statut in ('en_attente', 'pret', 'erreur')),
  erreur text check (erreur is null or char_length(erreur) <= 300),
  -- Fichier d'origine dans le bucket medias-publication.
  chemin text not null check (char_length(chemin) <= 300),
  nom_fichier text check (nom_fichier is null or char_length(nom_fichier) <= 120),
  type_mime text not null check (char_length(type_mime) <= 100),
  taille_octets bigint check (taille_octets is null or taille_octets > 0),
  largeur integer check (largeur is null or largeur > 0),
  hauteur integer check (hauteur is null or hauteur > 0),
  duree_secondes numeric(10, 3) check (duree_secondes is null or duree_secondes >= 0),
  -- { "4:5": { "chemin": "...", "largeur": 1080, "hauteur": 1350, "mode": "recadrage" }, … }
  formats jsonb not null default '{}'::jsonb check (jsonb_typeof(formats) = 'object'),
  etiquettes text[] not null default '{}'::text[] check (cardinality(etiquettes) <= 20),
  origine text not null default 'importe' check (origine in ('importe', 'ia')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists medias_publication_gestionnaire_idx on public.medias_publication (gestionnaire_id, created_at desc);
create index if not exists medias_publication_etiquettes_idx on public.medias_publication using gin (etiquettes);

-- 3. Publications ---------------------------------------------------------------
create table if not exists public.publications (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  titre text check (titre is null or char_length(titre) <= 120),
  texte_commun text not null default '' check (char_length(texte_commun) <= 70000),
  theme text check (theme is null or char_length(theme) <= 60),
  statut text not null default 'brouillon' check (statut in (
    'brouillon', 'a_valider', 'planifie', 'en_cours', 'publie', 'echec', 'attente_confirmation', 'annule')),
  prevue_le timestamptz,
  fuseau_horaire text not null default 'Africa/Dakar' check (fuseau_horaire in ('Africa/Dakar', 'Europe/Paris')),
  auteur_id uuid references public.profils(id) on delete set null,
  -- Circuit de validation (rôles de la phase 7 : aujourd'hui le titulaire).
  validation_requise boolean not null default true,
  validation_demandee_le timestamptz,
  validee_par uuid references public.profils(id) on delete set null,
  validee_le timestamptz,
  refus_commentaire text check (refus_commentaire is null or char_length(refus_commentaire) <= 1000),
  annulee_le timestamptz,
  publiee_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists publications_calendrier_idx on public.publications (gestionnaire_id, prevue_le);
create index if not exists publications_statut_idx on public.publications (gestionnaire_id, statut);

create table if not exists public.publication_versions (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid not null references public.publications(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  reseau text not null check (reseau in ('facebook', 'instagram', 'tiktok', 'linkedin', 'youtube')),
  -- post, carrousel, story, reel, video, short, photo (TikTok photo).
  format text not null check (format in ('post', 'carrousel', 'story', 'reel', 'video', 'short', 'photo')),
  -- Compte connecté cible (null en simulation, ou tant qu'il n'est pas choisi).
  channel_account_id uuid references public.channel_accounts(id) on delete set null,
  texte text not null default '' check (char_length(texte) <= 70000),
  hashtags text[] not null default '{}'::text[] check (cardinality(hashtags) <= 60),
  -- [{ "media_id": "...", "format": "4:5" | "1:1" | "9:16" | "1.91:1" | "original" }]
  medias jsonb not null default '[]'::jsonb check (jsonb_typeof(medias) = 'array'),
  -- Options propres au réseau : titre et miniature YouTube, confidentialité
  -- TikTok, etc.
  options jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  statut text not null default 'brouillon' check (statut in (
    'brouillon', 'a_valider', 'planifie', 'en_cours', 'publie', 'echec', 'attente_confirmation', 'annule')),
  lien_publie text check (lien_publie is null or char_length(lien_publie) <= 500),
  identifiant_externe text check (identifiant_externe is null or char_length(identifiant_externe) <= 200),
  erreur text check (erreur is null or char_length(erreur) <= 500),
  code_erreur text check (code_erreur is null or char_length(code_erreur) <= 60),
  tentatives integer not null default 0 check (tentatives >= 0),
  prochain_essai_le timestamptz,
  -- Réservation par le planificateur (une seule exécution à la fois).
  reserve_le timestamptz,
  publie_le timestamptz,
  attente_confirmation_le timestamptz,
  -- Publiée par le connecteur de simulation (jamais chez un client).
  simulation boolean not null default false,
  -- Échec demandé à la simulation (tests).
  simulation_echec boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (publication_id, reseau)
);
create index if not exists publication_versions_publication_idx on public.publication_versions (publication_id);
create index if not exists publication_versions_dues_idx on public.publication_versions (prochain_essai_le)
  where statut = 'planifie';

create table if not exists public.publication_validations (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid not null references public.publications(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  action text not null check (action in (
    'demande', 'validation', 'refus', 'planification', 'changement_date', 'retour_brouillon', 'annulation', 'confirmation')),
  auteur_id uuid references public.profils(id) on delete set null,
  commentaire text check (commentaire is null or char_length(commentaire) <= 1000),
  created_at timestamptz not null default now()
);
create index if not exists publication_validations_publication_idx on public.publication_validations (publication_id, created_at);

create table if not exists public.publication_statistiques (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.publication_versions(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  portee integer check (portee is null or portee >= 0),
  reactions integer check (reactions is null or reactions >= 0),
  commentaires integer check (commentaires is null or commentaires >= 0),
  vues integer check (vues is null or vues >= 0),
  partages integer check (partages is null or partages >= 0),
  simulation boolean not null default false,
  releve_le timestamptz not null default now()
);
create index if not exists publication_statistiques_version_idx on public.publication_statistiques (version_id, releve_le desc);

-- Droits : lecture de ses lignes, écritures par le serveur seulement.
alter table public.medias_publication enable row level security;
alter table public.publications enable row level security;
alter table public.publication_versions enable row level security;
alter table public.publication_validations enable row level security;
alter table public.publication_statistiques enable row level security;

drop policy if exists "medias_publication lecture du gestionnaire" on public.medias_publication;
create policy "medias_publication lecture du gestionnaire" on public.medias_publication
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "publications lecture du gestionnaire" on public.publications;
create policy "publications lecture du gestionnaire" on public.publications
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "publication_versions lecture du gestionnaire" on public.publication_versions;
create policy "publication_versions lecture du gestionnaire" on public.publication_versions
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "publication_validations lecture du gestionnaire" on public.publication_validations;
create policy "publication_validations lecture du gestionnaire" on public.publication_validations
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "publication_statistiques lecture du gestionnaire" on public.publication_statistiques;
create policy "publication_statistiques lecture du gestionnaire" on public.publication_statistiques
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

revoke all on public.medias_publication, public.publications, public.publication_versions,
  public.publication_validations, public.publication_statistiques from anon, authenticated;
grant select on public.medias_publication, public.publications, public.publication_versions,
  public.publication_validations, public.publication_statistiques to authenticated;
grant select, insert, update, delete on public.medias_publication, public.publications, public.publication_versions,
  public.publication_validations, public.publication_statistiques to service_role;

-- 4. Stockage -------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'medias-publication', 'medias-publication', false, 52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "lecture des medias de publication par leur propriétaire" on storage.objects;
create policy "lecture des medias de publication par leur propriétaire" on storage.objects
  for select to authenticated
  using (bucket_id = 'medias-publication' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 5. Types de notifications ---------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte',
  'whatsapp_erreur', 'transfert_humain', 'alerte_numero', 'meta_a_reconnecter',
  'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles',
  'publication_a_valider', 'publication_validee', 'publication_refusee', 'publication_echec',
  'publication_a_confirmer', 'publication_publiee'
]));

-- 6. Planificateur ------------------------------------------------------------
create or replace function public.publications_a_traiter()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.publication_versions v
     where (v.statut = 'planifie' and v.prochain_essai_le <= now())
        or (v.statut = 'en_cours' and v.reserve_le < now() - interval '10 minutes')
  );
$$;
revoke execute on function public.publications_a_traiter() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-publications') then
    perform cron.unschedule('akilai-publications');
  end if;
end $$;

select cron.schedule(
  'akilai-publications',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://app.akilai.sn/api/publication/planificateur',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || s.decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  )
  from vault.decrypted_secrets s
  where s.name = 'reprise_webhooks_secret'
    and public.publications_a_traiter();
  $job$
);
