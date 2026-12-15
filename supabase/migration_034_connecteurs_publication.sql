-- ============================================================================
-- Migration 034 — Phase 2b : connecteurs de publication réels LinkedIn,
-- TikTok et YouTube (Facebook et Instagram restent en simulation).
--
-- 1. channel_accounts : canal « youtube », fournisseurs linkedin / tiktok,
--    colonnes des comptes de publication (identifiant du compte sur le
--    réseau, type page / profil / compte / chaîne, jeton de renouvellement
--    chiffré, expirations, autorisations accordées, informations du compte).
--    Les jetons ne sont jamais lisibles par le client : aucun GRANT de
--    colonne à authenticated sur jeton_chiffre ni refresh_jeton_chiffre.
-- 2. connexions_publication_en_attente : comptes proposés après l'OAuth
--    (pages LinkedIn), jetons chiffrés, 15 min, backoffice seulement.
-- 3. envois_media : envoi des vidéos par morceaux réparti sur plusieurs
--    passages du planificateur (adresse d'envoi chiffrée), serveur seulement.
-- 4. quotas_api : consommation quotidienne des quotas (YouTube), serveur
--    seulement.
-- 5. publication_versions.stats_relevees_le et publications_a_traiter() :
--    relevé régulier des statistiques par la tâche existante.
-- 6. Notification compte_publication_a_reconnecter.
-- ============================================================================

-- 1. channel_accounts -----------------------------------------------------------
alter table public.channel_accounts drop constraint if exists channel_accounts_canal_check;
alter table public.channel_accounts add constraint channel_accounts_canal_check check (canal = any (array[
  'whatsapp', 'messenger', 'instagram', 'facebook', 'tiktok', 'linkedin', 'youtube', 'email'
]));

alter table public.channel_accounts drop constraint if exists channel_accounts_fournisseur_check;
alter table public.channel_accounts add constraint channel_accounts_fournisseur_check check (fournisseur = any (array[
  'twilio', 'meta', 'google', 'linkedin', 'tiktok', 'autre'
]));

alter table public.channel_accounts
  add column if not exists compte_externe_id text check (compte_externe_id is null or char_length(compte_externe_id) <= 200),
  add column if not exists type_compte text check (type_compte is null or type_compte in ('page', 'profil', 'compte', 'chaine')),
  add column if not exists refresh_jeton_chiffre text,
  add column if not exists refresh_expire_le timestamptz,
  add column if not exists autorisations text[] not null default '{}'::text[],
  add column if not exists avatar_url text check (avatar_url is null or char_length(avatar_url) <= 1000),
  add column if not exists infos_compte jsonb not null default '{}'::jsonb check (jsonb_typeof(infos_compte) = 'object'),
  add column if not exists alerte_expiration_le timestamptz;

comment on column public.channel_accounts.compte_externe_id is
  'Comptes de publication : URN LinkedIn (urn:li:organization:… / urn:li:person:…), open_id TikTok, identifiant de chaîne YouTube.';
comment on column public.channel_accounts.refresh_jeton_chiffre is
  'Jeton de renouvellement chiffré (AES-256-GCM, ENCRYPTION_KEY). Jamais lisible par le client.';

-- Un compte de réseau = une seule ligne par compte AkilAI.
create unique index if not exists channel_accounts_publication_unique
  on public.channel_accounts (gestionnaire_id, canal, compte_externe_id)
  where compte_externe_id is not null;

alter table public.channel_accounts drop constraint if exists channel_accounts_publication_coherent;
alter table public.channel_accounts add constraint channel_accounts_publication_coherent check (
  canal not in ('linkedin', 'tiktok', 'youtube') or (compte_externe_id is not null and type_compte is not null)
);

-- Colonnes lisibles par le client (pas les jetons).
grant select (compte_externe_id, type_compte, refresh_expire_le, autorisations, avatar_url, infos_compte, alerte_expiration_le)
  on public.channel_accounts to authenticated;

-- 2. Connexions en attente de choix (backoffice seulement) ---------------------------
create table if not exists public.connexions_publication_en_attente (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  reseau text not null check (reseau in ('linkedin', 'tiktok', 'youtube')),
  -- JSON chiffré : jetons et comptes proposés.
  donnees_chiffrees text not null,
  expire_le timestamptz not null default now() + interval '15 minutes',
  created_at timestamptz not null default now()
);
create index if not exists connexions_publication_en_attente_gestionnaire_idx on public.connexions_publication_en_attente (gestionnaire_id);
alter table public.connexions_publication_en_attente enable row level security;
revoke all on public.connexions_publication_en_attente from anon, authenticated;
grant select, insert, update, delete on public.connexions_publication_en_attente to service_role;

-- 3. Envois de médias par morceaux (serveur seulement) ---------------------------------
create table if not exists public.envois_media (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.publication_versions(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  media_id uuid not null references public.medias_publication(id) on delete cascade,
  reseau text not null check (reseau in ('linkedin', 'tiktok', 'youtube')),
  statut text not null default 'en_cours' check (statut in ('en_cours', 'envoye', 'pret', 'echec')),
  taille_octets bigint not null check (taille_octets > 0),
  octets_envoyes bigint not null default 0 check (octets_envoyes >= 0),
  -- JSON chiffré : adresse(s) d'envoi, jeton d'envoi, parties déjà envoyées.
  etat_chiffre text,
  -- Identifiant du média chez le réseau (URN LinkedIn, publish_id TikTok, id de vidéo YouTube).
  identifiant_externe text check (identifiant_externe is null or char_length(identifiant_externe) <= 300),
  erreur text check (erreur is null or char_length(erreur) <= 500),
  passages integer not null default 0 check (passages >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (version_id, media_id)
);
create index if not exists envois_media_version_idx on public.envois_media (version_id);
alter table public.envois_media enable row level security;
revoke all on public.envois_media from anon, authenticated;
grant select, insert, update, delete on public.envois_media to service_role;

-- 4. Quotas des API (serveur seulement) -----------------------------------------------
create table if not exists public.quotas_api (
  fournisseur text not null check (fournisseur in ('youtube', 'linkedin', 'tiktok')),
  -- Journée du quota (YouTube : minuit heure du Pacifique).
  jour date not null,
  compteur text not null check (compteur in ('unites', 'envois_video')),
  consomme integer not null default 0 check (consomme >= 0),
  updated_at timestamptz not null default now(),
  primary key (fournisseur, jour, compteur)
);
alter table public.quotas_api enable row level security;
revoke all on public.quotas_api from anon, authenticated;
grant select, insert, update, delete on public.quotas_api to service_role;

-- Consommation atomique : refuse (renvoie false) si la limite serait dépassée.
create or replace function public.consommer_quota_api(p_fournisseur text, p_jour date, p_compteur text, p_quantite integer, p_limite integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_consomme integer;
begin
  insert into public.quotas_api (fournisseur, jour, compteur, consomme)
  values (p_fournisseur, p_jour, p_compteur, 0)
  on conflict (fournisseur, jour, compteur) do nothing;

  update public.quotas_api
     set consomme = consomme + p_quantite, updated_at = now()
   where fournisseur = p_fournisseur and jour = p_jour and compteur = p_compteur
     and consomme + p_quantite <= p_limite
  returning consomme into v_consomme;
  return v_consomme is not null;
end;
$$;
revoke execute on function public.consommer_quota_api(text, date, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consommer_quota_api(text, date, text, integer, integer) to service_role;

-- 5. Statistiques relevées par la tâche existante ----------------------------------
alter table public.publication_versions
  add column if not exists stats_relevees_le timestamptz;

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
        or (v.statut = 'attente_confirmation' and not v.simulation
            and v.updated_at < now() - interval '15 minutes'
            and v.attente_confirmation_le > now() - interval '7 days')
        or (v.statut = 'publie' and not v.simulation
            and v.publie_le > now() - interval '30 days'
            and v.publie_le < now()
            and coalesce(v.stats_relevees_le, v.publie_le) < now() - interval '6 hours')
  );
$$;
revoke execute on function public.publications_a_traiter() from public, anon, authenticated;

-- 6. Notifications -----------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte',
  'whatsapp_erreur', 'transfert_humain', 'alerte_numero', 'meta_a_reconnecter',
  'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles',
  'publication_a_valider', 'publication_validee', 'publication_refusee', 'publication_echec',
  'publication_a_confirmer', 'publication_publiee', 'compte_publication_a_reconnecter'
]));
