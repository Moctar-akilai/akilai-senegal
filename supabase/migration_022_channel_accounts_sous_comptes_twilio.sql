-- ============================================================================
-- Migration 022 — Comptes de canaux (channel_accounts) et sous-comptes Twilio
-- ============================================================================
-- Contexte : un client connecte son numéro WhatsApp Business (Embedded Signup
-- Meta, coexistence) depuis le dashboard. AkilAI crée son sous-compte Twilio,
-- y enregistre son numéro comme Sender, puis rattache le numéro à un assistant.
--
-- 1. public.sous_comptes_twilio : SID du sous-compte Twilio de chaque client
--    (un seul par client). Table réservée au serveur : RLS activée, aucune
--    policy, aucun GRANT à anon/authenticated. Aucun auth token n'y est
--    stocké : il est relu à la demande via l'API Accounts avec les
--    identifiants du compte principal (option A, voir src/lib/whatsapp/sous-comptes.ts).
-- 2. public.channel_accounts : comptes connectés par client et par canal
--    (cahier des charges, phase 1), rempli ici pour WhatsApp. Le client lit
--    ses propres lignes (sans la colonne de jeton chiffré), n'écrit jamais :
--    toutes les écritures passent par service_role.
-- 3. Nettoyage de parametres_compte.numero_whatsapp (abandonnée, plus aucune
--    lecture ni écriture) : colonne et contrainte unique supprimées, le
--    déclencheur de protection est recréé sans elle.
-- 4. Notifications : deux nouveaux types (WhatsApp connecté / en erreur).
-- 5. pg_cron : le job de reprise appelle aussi la route quand un Sender est
--    en cours d'enregistrement (suivi du statut jusqu'à « en ligne »).
-- ============================================================================

-- 1. Sous-comptes Twilio -------------------------------------------------------

create table if not exists public.sous_comptes_twilio (
  gestionnaire_id uuid primary key references public.profils(id) on delete restrict,
  account_sid text not null unique check (account_sid ~ '^AC[0-9a-f]{32}$'),
  nom_convivial text not null,
  created_at timestamptz not null default now()
);

comment on table public.sous_comptes_twilio is
  'Sous-compte Twilio de chaque client (un par client). Serveur uniquement. Aucun auth token stocké.';

alter table public.sous_comptes_twilio enable row level security;
revoke all on table public.sous_comptes_twilio from public, anon, authenticated;
grant select, insert, update, delete on table public.sous_comptes_twilio to service_role;

-- 2. Comptes de canaux ---------------------------------------------------------

create table if not exists public.channel_accounts (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  canal text not null check (canal in ('whatsapp', 'messenger', 'instagram', 'facebook', 'tiktok', 'linkedin', 'email')),
  fournisseur text not null check (fournisseur in ('twilio', 'meta', 'google', 'autre')),
  -- en_cours : inscription ou enregistrement du Sender en cours ;
  -- en_attente_verification : Twilio attend un code de vérification ;
  -- en_ligne : prêt ; hors_ligne : coupé côté fournisseur ;
  -- erreur : échec (raison dans derniere_erreur) ; deconnecte : retiré.
  statut text not null default 'en_cours'
    check (statut in ('en_cours', 'en_attente_verification', 'en_ligne', 'hors_ligne', 'erreur', 'deconnecte')),
  -- Étape franchie du parcours (rend la reprise possible sans tout refaire).
  etape text not null default 'verifie'
    check (etape in ('verifie', 'sous_compte', 'sender', 'termine')),
  mode text check (mode in ('coexistence', 'api_seule')),
  numero_e164 text check (numero_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  waba_id text,
  phone_number_id text,
  twilio_sous_compte_sid text check (twilio_sous_compte_sid ~ '^AC[0-9a-f]{32}$'),
  twilio_sender_sid text unique check (twilio_sender_sid ~ '^XE[0-9a-fA-F]{32}$'),
  statut_fournisseur text,
  automatisation_id uuid references public.automatisations(id) on delete set null,
  derniere_erreur text,
  tentatives integer not null default 0 check (tentatives >= 0),
  -- Pour les futurs canaux à jeton (Messenger, Instagram…) : chiffré avec
  -- src/lib/integrations/chiffrement.ts, jamais lisible par le client.
  -- Toujours NULL pour WhatsApp (le jeton Meta n'est jamais conservé).
  jeton_chiffre text,
  jeton_expire_le timestamptz,
  derniere_verification_le timestamptz,
  en_ligne_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Un numéro n'appartient qu'à un seul gestionnaire.
  constraint channel_accounts_canal_numero_unique unique (canal, numero_e164),
  constraint channel_accounts_canal_phone_number_id_unique unique (canal, phone_number_id),
  constraint channel_accounts_jeton_hors_whatsapp check (canal <> 'whatsapp' or jeton_chiffre is null)
);

comment on table public.channel_accounts is
  'Comptes connectés par client et par canal. Lecture par le client (ses lignes, sans jeton), écriture serveur uniquement.';

create index if not exists channel_accounts_gestionnaire_idx on public.channel_accounts (gestionnaire_id);
create index if not exists channel_accounts_suivi_idx on public.channel_accounts (statut)
  where statut in ('en_cours', 'en_attente_verification');

create or replace function public.channel_accounts_maj_horodatage()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.channel_accounts_maj_horodatage() from public, anon, authenticated;

drop trigger if exists channel_accounts_maj_horodatage on public.channel_accounts;
create trigger channel_accounts_maj_horodatage
  before update on public.channel_accounts
  for each row execute function public.channel_accounts_maj_horodatage();

alter table public.channel_accounts enable row level security;

revoke all on table public.channel_accounts from public, anon, authenticated;
-- Lecture seule, colonne par colonne : jeton_chiffre et jeton_expire_le exclus.
grant select (
  id, gestionnaire_id, canal, fournisseur, statut, etape, mode, numero_e164, waba_id,
  phone_number_id, twilio_sous_compte_sid, twilio_sender_sid, statut_fournisseur,
  automatisation_id, derniere_erreur, tentatives, derniere_verification_le, en_ligne_le,
  created_at, updated_at
) on public.channel_accounts to authenticated;
grant select, insert, update, delete on table public.channel_accounts to service_role;

drop policy if exists "channel_accounts lecture du gestionnaire" on public.channel_accounts;
create policy "channel_accounts lecture du gestionnaire"
  on public.channel_accounts
  for select
  to authenticated
  using ((select auth.uid()) = gestionnaire_id);

-- 3. Nettoyage de parametres_compte.numero_whatsapp ---------------------------

drop trigger if exists proteger_colonnes_parametres_compte on public.parametres_compte;

alter table public.parametres_compte drop constraint if exists parametres_compte_numero_whatsapp_key;
alter table public.parametres_compte drop column if exists numero_whatsapp;

create trigger proteger_colonnes_parametres_compte
  before insert or update on public.parametres_compte
  for each row execute function public.proteger_colonnes_sensibles(
    'insert_interdit', 'gestionnaire_id', 'plan', 'limite_assistants',
    'whatsapp_waba_id', 'whatsapp_phone_number_id', 'whatsapp_mode_connexion'
  );

-- 4. Types de notification -----------------------------------------------------

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (
  type = any (array[
    'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee',
    'whatsapp_connecte', 'whatsapp_erreur'
  ])
);

-- 5. Suivi des Senders par le job pg_cron de reprise ---------------------------

-- Vrai s'il y a du travail pour /api/whatsapp/reprise : événements webhook à
-- reprendre, ou Sender WhatsApp en cours d'enregistrement non vérifié depuis
-- plus d'une minute.
create or replace function public.travail_whatsapp_en_attente()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.evenements_webhook_a_reprendre(1))
      or exists (
        select 1
          from public.channel_accounts c
         where c.canal = 'whatsapp'
           and c.statut in ('en_cours', 'en_attente_verification')
           and coalesce(c.derniere_verification_le, c.created_at) < now() - interval '1 minute'
      );
$$;

revoke execute on function public.travail_whatsapp_en_attente() from public, anon, authenticated;
grant execute on function public.travail_whatsapp_en_attente() to service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-reprise-webhooks') then
    perform cron.unschedule('akilai-reprise-webhooks');
  end if;
end $$;

select cron.schedule(
  'akilai-reprise-webhooks',
  '*/2 * * * *',
  $job$
  select net.http_post(
    url := 'https://app.akilai.sn/api/whatsapp/reprise',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || s.decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  )
  from vault.decrypted_secrets s
  where s.name = 'reprise_webhooks_secret'
    and public.travail_whatsapp_en_attente();
  $job$
);
