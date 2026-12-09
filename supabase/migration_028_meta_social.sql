-- ============================================================================
-- Migration 028 : Facebook (Messenger, commentaires) et Instagram (DM,
-- commentaires) via l'app Meta n° 2 « AkilAI Social » (1898231354947158).
-- L'app WhatsApp (26979608948403278), /api/meta/webhook et META_APP_SECRET
-- ne sont pas concernés.
--
-- 1. channel_accounts : une ligne par Page Facebook (canal facebook :
--    Messenger + commentaires) et une par compte Instagram pro (canal
--    instagram). Jeton de Page chiffré dans jeton_chiffre (AES-256-GCM),
--    jamais lisible par le client (droits par colonne).
-- 2. contacts : contacts identifiés par PSID / IGSID (sans téléphone).
-- 3. conversations : une conversation de commentaires par publication et
--    par auteur (publication_id).
-- 4. comments : commentaires reçus, réponse publique, réponse privée (une
--    seule, dans les 7 jours : contraintes en base).
-- 5. meta_connexions_en_attente : Pages proposées au client après l'OAuth
--    (jetons chiffrés, 15 min), backoffice seulement.
-- 6. demandes_suppression_meta : rappels de suppression des données Meta et
--    leur code de confirmation, backoffice seulement.
-- 7. webhook_events (fournisseur meta_social, type commentaire) et
--    notifications (meta_a_reconnecter).
-- ============================================================================

-- --- 1. channel_accounts ------------------------------------------------------

alter table public.channel_accounts
  add column if not exists page_id text,
  add column if not exists nom text,
  add column if not exists ig_user_id text,
  add column if not exists ig_username text,
  add column if not exists meta_user_id text,
  add column if not exists repondre_commentaires boolean not null default false,
  add column if not exists jeton_invalide_le timestamptz;

alter table public.channel_accounts drop constraint if exists channel_accounts_statut_check;
alter table public.channel_accounts add constraint channel_accounts_statut_check
  check (statut = any (array['en_cours','en_attente_verification','en_ligne','hors_ligne','erreur','deconnecte','a_reconnecter']));

alter table public.channel_accounts drop constraint if exists channel_accounts_canal_page_unique;
alter table public.channel_accounts add constraint channel_accounts_canal_page_unique unique (canal, page_id);
alter table public.channel_accounts drop constraint if exists channel_accounts_canal_ig_unique;
alter table public.channel_accounts add constraint channel_accounts_canal_ig_unique unique (canal, ig_user_id);

-- Une ligne facebook porte une Page ; une ligne instagram porte un compte IG
-- et la Page qui lui est reliée.
alter table public.channel_accounts drop constraint if exists channel_accounts_social_coherent;
alter table public.channel_accounts add constraint channel_accounts_social_coherent check (
  (canal <> 'facebook' or page_id is not null)
  and (canal <> 'instagram' or (ig_user_id is not null and page_id is not null))
);

create index if not exists channel_accounts_meta_user_idx on public.channel_accounts (meta_user_id) where meta_user_id is not null;

-- Lecture par le client : colonnes utiles à l'interface, jamais jeton_chiffre
-- ni meta_user_id.
grant select (page_id, nom, ig_user_id, ig_username, repondre_commentaires, jeton_invalide_le)
  on public.channel_accounts to authenticated;

-- --- 2. contacts ----------------------------------------------------------------

alter table public.contacts alter column telephone drop not null;
alter table public.contacts
  add column if not exists canal_origine text not null default 'whatsapp',
  add column if not exists identifiant_externe text,
  add column if not exists nom_utilisateur text,
  add column if not exists photo_url text;

alter table public.contacts drop constraint if exists contacts_canal_origine_check;
alter table public.contacts add constraint contacts_canal_origine_check
  check (canal_origine = any (array['whatsapp','messenger','facebook','instagram']));
alter table public.contacts drop constraint if exists contacts_identifiant_present;
alter table public.contacts add constraint contacts_identifiant_present
  check (telephone is not null or identifiant_externe is not null);
alter table public.contacts drop constraint if exists contacts_identifiant_externe_unique;
alter table public.contacts add constraint contacts_identifiant_externe_unique
  unique (gestionnaire_id, canal_origine, identifiant_externe);
-- authenticated a déjà SELECT sur toute la table (ses lignes, RLS).

-- --- 3. conversations -----------------------------------------------------------

alter table public.conversations
  add column if not exists publication_id text,
  add column if not exists publication_lien text,
  add column if not exists publication_apercu text;

alter table public.conversations drop constraint if exists conversations_unique;
alter table public.conversations add constraint conversations_unique
  unique nulls not distinct (gestionnaire_id, contact_id, canal, channel_account_id, publication_id);

-- --- 4. comments ----------------------------------------------------------------

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  channel_account_id uuid not null references public.channel_accounts(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  canal text not null check (canal in ('facebook', 'instagram')),
  commentaire_id text not null,
  publication_id text not null,
  parent_id text,
  texte text,
  commentaire_le timestamptz not null default now(),
  -- Réponse publique (sous le commentaire).
  reponse_publique_id text,
  reponse_publique_le timestamptz,
  -- Réponse privée (Messenger / Direct) : une seule, dans les 7 jours.
  reponse_privee_le timestamptz,
  reponse_privee_id text,
  ignore_ia boolean not null default false,
  created_at timestamptz not null default now(),
  constraint comments_commentaire_unique unique (canal, commentaire_id),
  constraint comments_reponse_privee_7_jours
    check (reponse_privee_le is null or reponse_privee_le <= commentaire_le + interval '7 days')
);

create index if not exists comments_conversation_idx on public.comments (conversation_id, commentaire_le);
create index if not exists comments_gestionnaire_idx on public.comments (gestionnaire_id);

-- Une réponse privée confirmée (reponse_privee_id renseigné) ne peut plus
-- être modifiée ni remplacée. Une réservation (date sans identifiant) peut
-- être annulée si l'envoi échoue.
create or replace function public.comments_reponse_privee_unique()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.reponse_privee_id is not null
     and (new.reponse_privee_id is distinct from old.reponse_privee_id
          or new.reponse_privee_le is distinct from old.reponse_privee_le) then
    raise exception 'Une seule réponse privée par commentaire.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.comments_reponse_privee_unique() from public, anon, authenticated;

drop trigger if exists comments_reponse_privee_unique on public.comments;
create trigger comments_reponse_privee_unique
  before update on public.comments
  for each row execute function public.comments_reponse_privee_unique();

alter table public.comments enable row level security;
drop policy if exists "comments lecture du gestionnaire" on public.comments;
create policy "comments lecture du gestionnaire" on public.comments
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
revoke all on public.comments from anon, authenticated;
grant select on public.comments to authenticated;
grant all on public.comments to service_role;

-- --- 5. meta_connexions_en_attente (backoffice seulement) ------------------------

create table if not exists public.meta_connexions_en_attente (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  meta_user_id text not null,
  -- JSON chiffré : Pages, comptes Instagram et jetons de Page.
  pages_chiffrees text not null,
  expire_le timestamptz not null default now() + interval '15 minutes',
  created_at timestamptz not null default now()
);
create index if not exists meta_connexions_en_attente_gestionnaire_idx on public.meta_connexions_en_attente (gestionnaire_id);
alter table public.meta_connexions_en_attente enable row level security;
revoke all on public.meta_connexions_en_attente from anon, authenticated;
grant all on public.meta_connexions_en_attente to service_role;

-- --- 6. demandes_suppression_meta (backoffice seulement) -------------------------

create table if not exists public.demandes_suppression_meta (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  -- Empreinte SHA-256 de l'identifiant Meta (jamais l'identifiant en clair).
  meta_user_empreinte text not null,
  statut text not null default 'recue' check (statut in ('recue', 'terminee')),
  bilan jsonb not null default '{}'::jsonb,
  recue_le timestamptz not null default now(),
  terminee_le timestamptz
);
alter table public.demandes_suppression_meta enable row level security;
revoke all on public.demandes_suppression_meta from anon, authenticated;
grant all on public.demandes_suppression_meta to service_role;

-- --- 7. webhook_events et notifications -----------------------------------------

alter table public.webhook_events drop constraint if exists webhook_events_fournisseur_check;
alter table public.webhook_events add constraint webhook_events_fournisseur_check
  check (fournisseur = any (array['twilio','meta','meta_social']));
alter table public.webhook_events drop constraint if exists webhook_events_type_evenement_check;
alter table public.webhook_events add constraint webhook_events_type_evenement_check
  check (type_evenement = any (array['message','message_entrant','echo','statut','autre','historique','contacts','compte','commentaire']));

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type = any (array['reponse_ticket','ticket_resolu','rappel_paiement','automatisation_activee','whatsapp_connecte','whatsapp_erreur','transfert_humain','alerte_numero','meta_a_reconnecter']));

-- Purge des connexions en attente expirées avec les webhooks traités.
select cron.schedule(
  'akilai-purge-meta-en-attente',
  '23 * * * *',
  $$ delete from public.meta_connexions_en_attente where expire_le < now() - interval '1 hour'; $$
);
