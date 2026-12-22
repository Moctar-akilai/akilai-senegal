-- ============================================================================
-- Migration 043 : module général de l'assistant
--   1. Base de connaissances (documents, sites web, photos) avec pgvector ;
--   2. Demandes qualifiées (formulaire défini par l'entreprise, demandes
--      enregistrées par l'assistant, photos jointes) ;
--   3. Horaires d'ouverture de l'entreprise (par jour, fermetures, message
--      hors horaires) ;
--   3 bis. Adresses de l'entreprise (localisation) ;
--   4. Outils de l'assistant activables par assistant ;
--   5. Crédits : tarifs d'indexation, de recherche et de description de photo.
--
-- Règles du projet : lecture de ses propres lignes par le client
-- (authenticated, SELECT seulement), toutes les écritures par le serveur
-- (service_role). Fonctions security definer : execute révoqué.
-- ============================================================================

create extension if not exists vector with schema extensions;

-- 1. Base de connaissances ---------------------------------------------------

create table if not exists public.connaissances_sources (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  type text not null check (type in ('document', 'site', 'photo')),
  titre text not null check (char_length(titre) between 1 and 120),
  description text check (description is null or char_length(description) <= 1000),
  etiquettes text[] not null default '{}' check (cardinality(etiquettes) <= 10),
  -- Fichier stocké dans le bucket privé « connaissances » ({gestionnaire}/…).
  chemin text,
  nom_fichier text check (nom_fichier is null or char_length(nom_fichier) <= 200),
  type_mime text,
  taille_octets integer check (taille_octets is null or taille_octets >= 0),
  largeur integer,
  hauteur integer,
  -- Site web : adresse de départ et pages lues.
  url_source text check (url_source is null or char_length(url_source) <= 500),
  pages jsonb not null default '[]'::jsonb,
  statut text not null default 'en_attente' check (statut in ('en_attente', 'en_cours', 'pret', 'erreur')),
  erreur text check (erreur is null or char_length(erreur) <= 500),
  nb_caracteres integer not null default 0,
  nb_morceaux integer not null default 0,
  credits numeric not null default 0,
  indexe_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint connaissances_sources_photo_description check (type <> 'photo' or (description is not null and char_length(btrim(description)) > 0))
);
create index if not exists connaissances_sources_gestionnaire_idx on public.connaissances_sources (gestionnaire_id, type, created_at desc);

create table if not exists public.connaissances_morceaux (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.connaissances_sources(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  position integer not null,
  contenu text not null check (char_length(contenu) <= 4000),
  -- Page du site d'où vient le passage (sources de type « site »).
  url_page text,
  embedding extensions.vector(1536) not null,
  created_at timestamptz not null default now()
);
create index if not exists connaissances_morceaux_source_idx on public.connaissances_morceaux (source_id, position);
create index if not exists connaissances_morceaux_gestionnaire_idx on public.connaissances_morceaux (gestionnaire_id);
create index if not exists connaissances_morceaux_embedding_idx
  on public.connaissances_morceaux using hnsw (embedding extensions.vector_cosine_ops);

alter table public.connaissances_sources enable row level security;
alter table public.connaissances_morceaux enable row level security;
revoke all on public.connaissances_sources, public.connaissances_morceaux from anon, authenticated;
grant select on public.connaissances_sources to authenticated;
grant all on public.connaissances_sources, public.connaissances_morceaux to service_role;
drop policy if exists "connaissances_sources_lecture" on public.connaissances_sources;
create policy "connaissances_sources_lecture" on public.connaissances_sources
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
-- connaissances_morceaux : aucun accès client (texte et vecteurs lus par le
-- serveur seulement, recherche par la fonction ci-dessous).

-- Recherche des passages les plus proches d'une question, pour UN compte.
create or replace function public.rechercher_connaissances(
  p_gestionnaire uuid,
  p_embedding extensions.vector(1536),
  p_nombre integer default 5,
  p_seuil double precision default 0.3
)
returns table (morceau_id uuid, source_id uuid, titre text, url_page text, contenu text, similarite double precision)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.source_id, s.titre, m.url_page, m.contenu, 1 - (m.embedding operator(extensions.<=>) p_embedding) as similarite
  from public.connaissances_morceaux m
  join public.connaissances_sources s on s.id = m.source_id and s.gestionnaire_id = p_gestionnaire and s.statut = 'pret'
  where m.gestionnaire_id = p_gestionnaire
    and 1 - (m.embedding operator(extensions.<=>) p_embedding) >= p_seuil
  order by m.embedding operator(extensions.<=>) p_embedding
  limit least(greatest(p_nombre, 1), 10);
$$;
revoke execute on function public.rechercher_connaissances(uuid, extensions.vector, integer, double precision) from public, anon, authenticated;
grant execute on function public.rechercher_connaissances(uuid, extensions.vector, integer, double precision) to service_role;

-- Bucket privé : documents (PDF, DOCX, TXT) et photos. Aucune policy client :
-- import par URL d'envoi signée délivrée par le serveur, lecture par URL
-- signée temporaire.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'connaissances', 'connaissances', false, 10485760,
  array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 2. Demandes qualifiées ------------------------------------------------------

create table if not exists public.formulaires_demande (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null unique references public.profils(id) on delete cascade,
  nom text not null default 'Demande' check (char_length(nom) between 1 and 80),
  -- [{ cle, libelle, type, obligatoire, consigne, choix[] }]
  champs jsonb not null default '[]'::jsonb check (jsonb_typeof(champs) = 'array' and jsonb_array_length(champs) <= 20),
  message_confirmation text check (message_confirmation is null or char_length(message_confirmation) <= 600),
  decrire_photos boolean not null default false,
  metier_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.demandes (
  id uuid primary key default gen_random_uuid(),
  reference text generated always as (upper(substr(replace(id::text, '-', ''), 1, 6))) stored,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  automatisation_id uuid references public.automatisations(id) on delete set null,
  canal text,
  statut text not null default 'nouvelle' check (statut in ('nouvelle', 'en_cours', 'traitee', 'annulee')),
  resume text check (resume is null or char_length(resume) <= 500),
  -- [{ cle, libelle, type, valeur }] : copie des champs au moment de la demande.
  valeurs jsonb not null default '[]'::jsonb check (jsonb_typeof(valeurs) = 'array'),
  notes text check (notes is null or char_length(notes) <= 4000),
  traitee_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists demandes_gestionnaire_idx on public.demandes (gestionnaire_id, created_at desc);
create index if not exists demandes_gestionnaire_statut_idx on public.demandes (gestionnaire_id, statut);
create index if not exists demandes_contact_idx on public.demandes (contact_id);

create table if not exists public.demandes_photos (
  id uuid primary key default gen_random_uuid(),
  demande_id uuid not null references public.demandes(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  message_id uuid references public.messages(id) on delete set null,
  -- Chemin dans le bucket medias-messages (photo reçue dans la conversation).
  chemin text not null,
  type_mime text,
  description_ia text check (description_ia is null or char_length(description_ia) <= 600),
  created_at timestamptz not null default now(),
  unique (demande_id, chemin)
);
create index if not exists demandes_photos_demande_idx on public.demandes_photos (demande_id);

alter table public.formulaires_demande enable row level security;
alter table public.demandes enable row level security;
alter table public.demandes_photos enable row level security;
revoke all on public.formulaires_demande, public.demandes, public.demandes_photos from anon, authenticated;
grant select on public.formulaires_demande, public.demandes, public.demandes_photos to authenticated;
grant all on public.formulaires_demande, public.demandes, public.demandes_photos to service_role;
drop policy if exists "formulaires_demande_lecture" on public.formulaires_demande;
create policy "formulaires_demande_lecture" on public.formulaires_demande
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "demandes_lecture" on public.demandes;
create policy "demandes_lecture" on public.demandes
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "demandes_photos_lecture" on public.demandes_photos;
create policy "demandes_photos_lecture" on public.demandes_photos
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

-- 3. Horaires d'ouverture -----------------------------------------------------

create table if not exists public.horaires_entreprise (
  gestionnaire_id uuid primary key references public.profils(id) on delete cascade,
  -- Faux : l'assistant répond à toute heure (comportement d'avant).
  actif boolean not null default false,
  -- { "1": [{ "debut": "08:00", "fin": "12:30" }, …], …, "7": [] } (1 = lundi)
  plages jsonb not null default '{}'::jsonb check (jsonb_typeof(plages) = 'object'),
  -- 'assistant' : l'assistant répond et dit que l'équipe reviendra ;
  -- 'message' : seulement le message automatique.
  mode_hors_horaires text not null default 'message' check (mode_hors_horaires in ('assistant', 'message')),
  message_hors_horaires text check (message_hors_horaires is null or char_length(message_hors_horaires) <= 600),
  updated_at timestamptz not null default now()
);

create table if not exists public.fermetures_entreprise (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  type text not null default 'exceptionnelle' check (type in ('ferie', 'exceptionnelle')),
  date_debut date not null,
  date_fin date not null,
  motif text check (motif is null or char_length(motif) <= 120),
  created_at timestamptz not null default now(),
  constraint fermetures_entreprise_dates check (date_fin >= date_debut and date_fin - date_debut <= 366)
);
create index if not exists fermetures_entreprise_gestionnaire_idx on public.fermetures_entreprise (gestionnaire_id, date_debut);

alter table public.horaires_entreprise enable row level security;
alter table public.fermetures_entreprise enable row level security;
revoke all on public.horaires_entreprise, public.fermetures_entreprise from anon, authenticated;
grant select on public.horaires_entreprise, public.fermetures_entreprise to authenticated;
grant all on public.horaires_entreprise, public.fermetures_entreprise to service_role;
drop policy if exists "horaires_entreprise_lecture" on public.horaires_entreprise;
create policy "horaires_entreprise_lecture" on public.horaires_entreprise
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "fermetures_entreprise_lecture" on public.fermetures_entreprise;
create policy "fermetures_entreprise_lecture" on public.fermetures_entreprise
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

-- 3 bis. Adresses de l'entreprise ---------------------------------------------

create table if not exists public.adresses_entreprise (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 80),
  adresse text not null check (char_length(adresse) between 1 and 300),
  lien_maps text not null check (lien_maps ~ '^https://' and char_length(lien_maps) <= 600),
  latitude double precision check (latitude is null or latitude between -90 and 90),
  longitude double precision check (longitude is null or longitude between -180 and 180),
  position integer not null default 0,
  -- Contenus « twilio/location » déjà créés : { "<AccountSid>": "HX…" }.
  contenus_localisation jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint adresses_entreprise_coordonnees check ((latitude is null) = (longitude is null))
);
create index if not exists adresses_entreprise_gestionnaire_idx on public.adresses_entreprise (gestionnaire_id, position);

alter table public.adresses_entreprise enable row level security;
revoke all on public.adresses_entreprise from anon, authenticated;
grant select (id, gestionnaire_id, nom, adresse, lien_maps, latitude, longitude, position, created_at, updated_at) on public.adresses_entreprise to authenticated;
grant all on public.adresses_entreprise to service_role;
drop policy if exists "adresses_entreprise_lecture" on public.adresses_entreprise;
create policy "adresses_entreprise_lecture" on public.adresses_entreprise
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

-- 4. Outils de l'assistant (désactivés par défaut : aucun assistant existant
-- ne change de comportement) ---------------------------------------------------

alter table public.automatisations
  add column if not exists outil_connaissances_actif boolean not null default false,
  add column if not exists outil_photos_actif boolean not null default false,
  add column if not exists outil_localisation_actif boolean not null default false,
  add column if not exists outil_demandes_actif boolean not null default false;

-- Notifications : nouvelle demande enregistrée par l'assistant.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur',
  'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee',
  'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee',
  'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande'
]));

-- 5. Crédits (module « ia ») : tarifs de départ, réglables dans /admin/credits.
insert into public.tarifs_credits (action, categorie, pays, credits, cout_fournisseur_estime, devise, libelle, actif)
select 'ia_indexation', null, '*', 1, 0.001, 'USD', 'Indexation de la base de connaissances (par tranche de 20 000 caractères)', true
where not exists (select 1 from public.tarifs_credits where action = 'ia_indexation');
insert into public.tarifs_credits (action, categorie, pays, credits, cout_fournisseur_estime, devise, libelle, actif)
select 'ia_recherche', null, '*', 0.1, 0.0001, 'USD', 'Recherche dans la base de connaissances (par question)', true
where not exists (select 1 from public.tarifs_credits where action = 'ia_recherche');
insert into public.tarifs_credits (action, categorie, pays, credits, cout_fournisseur_estime, devise, libelle, actif)
select 'ia_description_photo', null, '*', 0.5, 0.003, 'USD', 'Description d''une photo jointe à une demande (IA)', true
where not exists (select 1 from public.tarifs_credits where action = 'ia_description_photo');
