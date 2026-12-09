-- ============================================================================
-- Migration 030 : modèles de messages WhatsApp, coûts, accord des contacts,
-- notification de transfert à l'équipe, modèle de données des campagnes.
--
-- 1. modeles_whatsapp : un modèle par numéro (channel_accounts), créé dans le
--    sous-compte Twilio du client (Content API) et soumis à Meta pour son
--    WABA. Le corps garde des variables nommées ({{prenom}}) ; elles sont
--    converties en {{1}}, {{2}}… à l'envoi à Twilio (WhatsApp exige des
--    variables numérotées et consécutives hors fenêtre de 24 h). Le modèle
--    de notification d'AkilAI est rangé sur la ligne du numéro interne
--    (origine = 'interne', compte Twilio principal).
-- 2. couts_messages : registre des coûts des messages payants (prix réel
--    relu chez Twilio après l'envoi, estimation en attendant), réutilisable
--    par le futur système de crédits.
-- 3. contacts : accord marketing WhatsApp (oui / non / inconnu, date,
--    source, preuve) + exclusions_whatsapp (STOP).
-- 4. numeros_equipe_notification : numéros de l'équipe prévenus sur
--    WhatsApp à chaque transfert, avec la date de l'accord.
-- 5. Étape B (aucun écran pour l'instant) : segments_contacts, campagnes,
--    envois_campagne.
-- 6. notifications : types modele_approuve, modele_refuse, modele_en_pause.
--
-- Droits (règle 1 de CLAUDE.md) : le client lit ses lignes (SELECT +
-- policy), toutes les écritures passent par le serveur (service_role).
-- ============================================================================

-- 1. Modèles ------------------------------------------------------------------
create table if not exists public.modeles_whatsapp (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  channel_account_id uuid not null references public.channel_accounts(id) on delete cascade,
  nom text not null check (nom ~ '^[a-z0-9_]{1,100}$'),
  langue text not null default 'fr' check (langue in ('fr', 'en')),
  categorie text not null check (categorie in ('utilitaire', 'marketing', 'authentification')),
  -- Catégorie retenue par Meta (peut différer : recatégorisation).
  categorie_meta text check (categorie_meta in ('utilitaire', 'marketing', 'authentification')),
  corps text not null check (char_length(corps) between 1 and 1024),
  -- [{ "nom": "prenom", "exemple": "Awa" }] dans l'ordre d'apparition.
  variables jsonb not null default '[]'::jsonb check (jsonb_typeof(variables) = 'array'),
  entete text check (entete is null or char_length(entete) <= 60),
  pied text check (pied is null or char_length(pied) <= 60),
  -- [{ "type": "reponse_rapide", "titre": "Oui" } | { "type": "url", "titre": "Voir", "url": "https://…" }]
  boutons jsonb not null default '[]'::jsonb check (jsonb_typeof(boutons) = 'array'),
  origine text not null default 'client' check (origine in ('client', 'depart', 'interne')),
  twilio_content_sid text unique,
  statut text not null default 'brouillon'
    check (statut in ('brouillon', 'soumis', 'en_attente', 'approuve', 'refuse', 'en_pause', 'desactive', 'erreur')),
  motif_refus text,
  erreur text,
  soumis_le timestamptz,
  approuve_le timestamptz,
  statut_le timestamptz,
  derniere_verification_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel_account_id, nom, langue)
);

create index if not exists modeles_whatsapp_gestionnaire_idx on public.modeles_whatsapp (gestionnaire_id);
create index if not exists modeles_whatsapp_a_suivre_idx on public.modeles_whatsapp (derniere_verification_le)
  where statut in ('soumis', 'en_attente', 'approuve', 'en_pause');

comment on table public.modeles_whatsapp is
  'Modèles WhatsApp (Twilio Content API + approbation Meta) par numéro. Lecture par le client, écritures serveur.';

alter table public.modeles_whatsapp enable row level security;
drop policy if exists "modeles_whatsapp lecture du gestionnaire" on public.modeles_whatsapp;
create policy "modeles_whatsapp lecture du gestionnaire" on public.modeles_whatsapp
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
revoke all on public.modeles_whatsapp from anon, authenticated;
grant select on public.modeles_whatsapp to authenticated;
grant select, insert, update, delete on public.modeles_whatsapp to service_role;

-- 2. Registre des coûts -------------------------------------------------------
create table if not exists public.couts_messages (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  message_id uuid references public.messages(id) on delete set null,
  modele_id uuid references public.modeles_whatsapp(id) on delete set null,
  canal text not null default 'whatsapp',
  nature text not null check (nature in ('modele', 'notification_equipe', 'campagne')),
  categorie text check (categorie in ('utilitaire', 'marketing', 'authentification')),
  fournisseur text not null default 'twilio',
  identifiant_fournisseur text not null unique,
  -- 'principal' ou SID du sous-compte : nécessaire pour relire le prix.
  -- Serveur seulement (pas de GRANT au client sur cette colonne).
  compte_twilio text not null,
  montant numeric(12, 5),
  devise text,
  montant_estime numeric(12, 5),
  statut text not null default 'en_attente' check (statut in ('en_attente', 'definitif', 'estime')),
  tentatives integer not null default 0,
  releve_le timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists couts_messages_gestionnaire_idx on public.couts_messages (gestionnaire_id, created_at desc);
create index if not exists couts_messages_en_attente_idx on public.couts_messages (created_at) where statut = 'en_attente';

comment on table public.couts_messages is
  'Coût fournisseur de chaque message payant (prix Twilio relu après envoi, sinon estimation). Base du futur système de crédits.';

alter table public.couts_messages enable row level security;
drop policy if exists "couts_messages lecture du gestionnaire" on public.couts_messages;
create policy "couts_messages lecture du gestionnaire" on public.couts_messages
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
revoke all on public.couts_messages from anon, authenticated;
grant select (id, gestionnaire_id, message_id, modele_id, canal, nature, categorie, fournisseur, montant, devise,
  montant_estime, statut, created_at) on public.couts_messages to authenticated;
grant select, insert, update, delete on public.couts_messages to service_role;

-- 3. Accord des contacts et exclusions ---------------------------------------
alter table public.contacts
  add column if not exists consentement_marketing text not null default 'inconnu'
    check (consentement_marketing in ('oui', 'non', 'inconnu')),
  add column if not exists consentement_le timestamptz,
  add column if not exists consentement_source text
    check (consentement_source in ('formulaire', 'conversation', 'import', 'qr_code', 'publicite', 'stop', 'start')),
  add column if not exists consentement_preuve text check (consentement_preuve is null or char_length(consentement_preuve) <= 500);

comment on column public.contacts.consentement_marketing is
  'Accord du contact pour les messages marketing WhatsApp : oui / non / inconnu. Un modèle marketing exige oui.';

create index if not exists contacts_consentement_idx on public.contacts (gestionnaire_id, consentement_marketing);

create table if not exists public.exclusions_whatsapp (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  telephone text not null,
  contact_id uuid references public.contacts(id) on delete set null,
  raison text not null default 'stop' check (raison in ('stop', 'manuel')),
  created_at timestamptz not null default now(),
  unique (gestionnaire_id, telephone)
);

comment on table public.exclusions_whatsapp is
  'Numéros qui ont demandé à ne plus recevoir de messages marketing (STOP). Retirés par START.';

alter table public.exclusions_whatsapp enable row level security;
drop policy if exists "exclusions_whatsapp lecture du gestionnaire" on public.exclusions_whatsapp;
create policy "exclusions_whatsapp lecture du gestionnaire" on public.exclusions_whatsapp
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
revoke all on public.exclusions_whatsapp from anon, authenticated;
grant select on public.exclusions_whatsapp to authenticated;
grant select, insert, update, delete on public.exclusions_whatsapp to service_role;

-- 4. Numéros de l'équipe prévenus des transferts ------------------------------
create table if not exists public.numeros_equipe_notification (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  automatisation_id uuid not null references public.automatisations(id) on delete cascade,
  telephone text not null check (telephone ~ '^\+[1-9][0-9]{6,14}$'),
  nom text check (nom is null or char_length(nom) <= 80),
  -- Case cochée par le client : la personne a accepté d'être prévenue.
  consentement_le timestamptz not null,
  actif boolean not null default true,
  dernier_test_le timestamptz,
  dernier_envoi_le timestamptz,
  derniere_erreur text,
  created_at timestamptz not null default now(),
  unique (automatisation_id, telephone)
);

create index if not exists numeros_equipe_notification_gestionnaire_idx on public.numeros_equipe_notification (gestionnaire_id);

alter table public.numeros_equipe_notification enable row level security;
drop policy if exists "numeros_equipe_notification lecture du gestionnaire" on public.numeros_equipe_notification;
create policy "numeros_equipe_notification lecture du gestionnaire" on public.numeros_equipe_notification
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
revoke all on public.numeros_equipe_notification from anon, authenticated;
grant select on public.numeros_equipe_notification to authenticated;
grant select, insert, update, delete on public.numeros_equipe_notification to service_role;

-- 5. Campagnes (étape B : modèle de données seulement) ------------------------
create table if not exists public.segments_contacts (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 120),
  -- Filtres (statut, étiquettes, dates…) ; l'accord marketing est toujours
  -- exigé à l'envoi, quel que soit le segment.
  filtres jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.campagnes (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 120),
  channel_account_id uuid references public.channel_accounts(id) on delete set null,
  modele_id uuid references public.modeles_whatsapp(id) on delete set null,
  segment_id uuid references public.segments_contacts(id) on delete set null,
  variables jsonb not null default '{}'::jsonb,
  statut text not null default 'brouillon'
    check (statut in ('brouillon', 'programmee', 'en_cours', 'terminee', 'annulee', 'echec')),
  programmee_le timestamptz,
  demarree_le timestamptz,
  terminee_le timestamptz,
  nb_cibles integer not null default 0,
  nb_exclus integer not null default 0,
  nb_envoyes integer not null default 0,
  nb_livres integer not null default 0,
  nb_lus integer not null default 0,
  nb_echecs integer not null default 0,
  nb_reponses integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.envois_campagne (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  campagne_id uuid not null references public.campagnes(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  message_id uuid references public.messages(id) on delete set null,
  statut text not null default 'en_attente'
    check (statut in ('en_attente', 'exclu', 'envoye', 'livre', 'lu', 'echec', 'repondu')),
  motif_exclusion text check (motif_exclusion in ('sans_accord', 'stop', 'sans_telephone', 'doublon')),
  identifiant_fournisseur text unique,
  erreur text,
  envoye_le timestamptz,
  created_at timestamptz not null default now(),
  unique (campagne_id, contact_id)
);

create index if not exists segments_contacts_gestionnaire_idx on public.segments_contacts (gestionnaire_id);
create index if not exists campagnes_gestionnaire_idx on public.campagnes (gestionnaire_id);
create index if not exists envois_campagne_campagne_idx on public.envois_campagne (campagne_id, statut);
create index if not exists envois_campagne_gestionnaire_idx on public.envois_campagne (gestionnaire_id);

alter table public.segments_contacts enable row level security;
alter table public.campagnes enable row level security;
alter table public.envois_campagne enable row level security;

drop policy if exists "segments_contacts lecture du gestionnaire" on public.segments_contacts;
create policy "segments_contacts lecture du gestionnaire" on public.segments_contacts
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "campagnes lecture du gestionnaire" on public.campagnes;
create policy "campagnes lecture du gestionnaire" on public.campagnes
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "envois_campagne lecture du gestionnaire" on public.envois_campagne;
create policy "envois_campagne lecture du gestionnaire" on public.envois_campagne
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

revoke all on public.segments_contacts, public.campagnes, public.envois_campagne from anon, authenticated;
grant select on public.segments_contacts, public.campagnes, public.envois_campagne to authenticated;
grant select, insert, update, delete on public.segments_contacts, public.campagnes, public.envois_campagne to service_role;

-- 6. Types de notifications ---------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte',
  'whatsapp_erreur', 'transfert_humain', 'alerte_numero', 'meta_a_reconnecter',
  'modele_approuve', 'modele_refuse', 'modele_en_pause'
]));
