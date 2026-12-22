-- ============================================================================
-- Migration 048 — AkilAI Connect, étape 2 : livraison par Uber Direct pour le
-- module Restaurant.
--
-- Chaque établissement utilise SON compte Uber Direct (c'est lui qui est
-- facturé par Uber). Identifiants (Customer ID, Client ID, Client Secret, clé
-- de signature des webhooks) collés par le restaurant depuis l'onglet
-- Developer de direct.uber.com, vérifiés par l'obtention d'un jeton
-- (client_credentials, portée eats.deliveries), chiffrés (AES-256-GCM,
-- chiffrement.ts), jamais lus par le navigateur. Le jeton (30 jours) est mis
-- en cache chiffré jusqu'à son expiration.
--
-- 1. restaurant_uber_direct : un compte par établissement (serveur seulement :
--    RLS activée, aucune policy ni GRANT client).
-- 2. restaurant_paniers : devis Uber du récapitulatif, téléphone du client
--    (Messenger, Instagram : le livreur en a besoin).
-- 3. restaurant_commandes : course Uber (identifiant, statut, livreur,
--    heures estimées, lien de suivi, frais facturés par Uber, essais, erreur).
-- 4. webhook_events accepte le fournisseur 'uber_direct' (type 'livraison').
-- 5. Notification 'livraison_erreur' (course impossible → mode manuel).
-- 6. restaurant_a_traiter() : courses à créer, à réessayer, à vérifier.
--
-- Les réglages (mode d'expédition 'uber_direct', frais par zone ou tarif
-- Uber avec marge/prise en charge, moment de création de la course) vivent
-- dans le jsonb restaurant_etablissements.livraison : rien ne change pour
-- les établissements sans Uber Direct.
-- ============================================================================

-- 1. Comptes Uber Direct ------------------------------------------------------------
create table if not exists public.restaurant_uber_direct (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  -- Organisation Uber Direct (UUID ou « cus_… »), dans l'URL des appels.
  customer_id text not null check (char_length(customer_id) between 8 and 80),
  -- { client_id, client_secret, signing_key? } chiffré.
  identifiants_chiffres text not null,
  client_id_apercu text check (client_id_apercu is null or char_length(client_id_apercu) <= 40),
  signature_configuree boolean not null default false,
  -- Jeton d'accès (30 jours, non renouvelable : on en redemande un) chiffré.
  jeton_chiffre text,
  jeton_expire_le timestamptz,
  jeton_demande_le timestamptz,
  -- Téléphone de retrait donné au livreur (format international).
  telephone_retrait text not null check (telephone_retrait ~ '^\+[0-9]{6,16}$'),
  -- Déclaré par le restaurant (identifiants de l'environnement de test),
  -- corrigé par le champ live_mode des courses renvoyées par Uber.
  mode_test boolean not null default true,
  statut text not null default 'connecte' check (statut in ('connecte', 'erreur')),
  derniere_erreur text check (derniere_erreur is null or char_length(derniere_erreur) <= 300),
  verifie_le timestamptz,
  dernier_webhook_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (etablissement_id)
);
create index if not exists restaurant_uber_direct_gestionnaire_idx on public.restaurant_uber_direct (gestionnaire_id);

alter table public.restaurant_uber_direct enable row level security;
revoke all on table public.restaurant_uber_direct from public, anon, authenticated;
grant all on table public.restaurant_uber_direct to service_role;
comment on table public.restaurant_uber_direct is
  'Compte Uber Direct de chaque établissement (identifiants et jeton chiffrés). Serveur seulement : jamais lu par le navigateur.';

-- 2. Paniers : devis du récapitulatif ---------------------------------------------
-- La table reste réservée au serveur (aucun accès client, migration 045).
alter table public.restaurant_paniers
  add column if not exists uber_devis jsonb check (uber_devis is null or jsonb_typeof(uber_devis) = 'object'),
  add column if not exists telephone_client text check (telephone_client is null or telephone_client ~ '^\+[0-9]{6,16}$');

-- 3. Commandes : course Uber ------------------------------------------------------
alter table public.restaurant_commandes
  add column if not exists uber_statut text check (uber_statut is null or uber_statut in (
    'a_creer', 'creation', 'erreur', 'echec',
    'pending', 'pickup', 'pickup_complete', 'dropoff', 'delivered', 'canceled', 'returned')),
  add column if not exists uber_delivery_id text check (uber_delivery_id is null or char_length(uber_delivery_id) <= 80),
  add column if not exists uber_quote_id text check (uber_quote_id is null or char_length(uber_quote_id) <= 80),
  add column if not exists uber_devis_expire_le timestamptz,
  add column if not exists uber_tracking_url text check (uber_tracking_url is null or (char_length(uber_tracking_url) <= 500 and uber_tracking_url ~ '^https://')),
  -- Frais facturés au restaurant par Uber (unités de la devise).
  add column if not exists uber_frais numeric(12, 2) check (uber_frais is null or uber_frais >= 0),
  add column if not exists uber_devise text check (uber_devise is null or char_length(uber_devise) = 3),
  add column if not exists uber_mode_test boolean,
  -- Prénom + initiale, véhicule (jamais le téléphone ni la position).
  add column if not exists uber_livreur jsonb check (uber_livreur is null or jsonb_typeof(uber_livreur) = 'object'),
  add column if not exists uber_retrait_eta timestamptz,
  add column if not exists uber_livraison_eta timestamptz,
  add column if not exists uber_creation_prevue_le timestamptz,
  add column if not exists uber_tentatives integer not null default 0 check (uber_tentatives between 0 and 20),
  add column if not exists uber_prochain_essai_le timestamptz,
  add column if not exists uber_prochaine_verif_le timestamptz,
  add column if not exists uber_erreur text check (uber_erreur is null or char_length(uber_erreur) <= 300),
  add column if not exists uber_annulee_par_restaurant boolean not null default false,
  add column if not exists uber_maj_le timestamptz;
create unique index if not exists restaurant_commandes_uber_delivery_idx
  on public.restaurant_commandes (uber_delivery_id) where uber_delivery_id is not null;
create index if not exists restaurant_commandes_uber_a_traiter_idx
  on public.restaurant_commandes (uber_statut) where uber_statut in ('a_creer', 'erreur', 'pending', 'pickup', 'pickup_complete', 'dropoff');

-- 4. Webhooks Uber Direct -----------------------------------------------------------
alter table public.webhook_events drop constraint if exists webhook_events_fournisseur_check;
alter table public.webhook_events add constraint webhook_events_fournisseur_check
  check (fournisseur = any (array['twilio', 'meta', 'meta_social', 'hubrise', 'uber_direct']));
alter table public.webhook_events drop constraint if exists webhook_events_type_evenement_check;
alter table public.webhook_events add constraint webhook_events_type_evenement_check
  check (type_evenement = any (array['message', 'message_entrant', 'echo', 'statut', 'autre', 'historique', 'contacts', 'compte', 'commentaire', 'retrait', 'caisse', 'livraison']));

-- 5. Notifications --------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type = any (array['reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur', 'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause', 'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee', 'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee', 'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande', 'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur', 'caisse_erreur', 'commande_caisse_attente', 'livraison_erreur']));

-- 6. Tâches automatiques ------------------------------------------------------------
create or replace function public.restaurant_a_traiter()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.restaurant_commandes c
             join public.restaurant_etablissements e on e.id = c.etablissement_id
            where c.statut = 'nouvelle'
              and coalesce(c.recue_le, c.created_at) < now() - make_interval(mins => e.delai_acceptation_minutes)
              and (c.hubrise_statut is null or c.hubrise_alerte_le is null)
         )
      or exists (
           select 1 from public.restaurant_paniers p
            where p.statut = 'actif'
              and (p.derniere_activite_le < now() - interval '2 hours'
                   or (p.rappel_envoye_le is null and p.derniere_activite_le < now() - interval '1 hour'
                       and jsonb_array_length(p.articles) > 0))
         )
      or exists (select 1 from public.restaurant_paiements r where r.statut = 'en_attente')
      or exists (
           select 1 from public.restaurant_commandes c
            where c.hubrise_statut in ('a_envoyer', 'erreur')
              and coalesce(c.hubrise_prochain_essai_le, c.created_at) <= now()
         )
      or exists (
           select 1 from public.restaurant_hubrise h
             join public.restaurant_etablissements e on e.id = h.etablissement_id
            where h.statut = 'connecte' and e.menu_source = 'hubrise'
              and coalesce(h.prochaine_synchro_le, now()) <= now()
         )
      -- Uber Direct : course à créer à l'heure prévue, nouvel essai, ou
      -- vérification d'une course en cours (filet si un webhook manque).
      or exists (
           select 1 from public.restaurant_commandes c
            where (c.uber_statut = 'a_creer' and c.uber_creation_prevue_le is not null and c.uber_creation_prevue_le <= now())
               or (c.uber_statut = 'erreur' and coalesce(c.uber_prochain_essai_le, now()) <= now())
               or (c.uber_statut in ('pending', 'pickup', 'pickup_complete', 'dropoff')
                   and coalesce(c.uber_prochaine_verif_le, now()) <= now())
         );
$$;
revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;
