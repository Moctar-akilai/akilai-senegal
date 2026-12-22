-- ============================================================================
-- Migration 049 — AkilAI Connect, étape 3 : livraison par Stuart et cadre
-- commun des prestataires de livraison (Uber Direct, Stuart).
--
-- Chaque établissement utilise SON compte Stuart (c'est lui qui est facturé
-- par Stuart). Identifiants de l'API (Client ID, Client Secret) collés par le
-- restaurant depuis le tableau de bord Stuart, vérifiés par l'obtention d'un
-- jeton (client_credentials, portée api) puis une demande de tarif,
-- chiffrés (AES-256-GCM, chiffrement.ts), jamais lus par le navigateur.
--
-- 1. restaurant_stuart : un compte par établissement (serveur seulement :
--    RLS activée, aucune policy ni GRANT client). Abonnement webhook v3 créé
--    par AkilAI avec un en-tête d'authentification et une clé secrète
--    générée (chiffrée) : la doc Stuart vérifie l'authenticité par cette
--    clé partagée.
-- 2. restaurant_commandes : les colonnes uber_* (migration 048, aucune
--    donnée en production) deviennent les colonnes communes livraison_*,
--    avec le prestataire, l'identifiant de la course (job Stuart), la
--    référence envoyée au prestataire, et la bascule vers l'autre
--    prestataire (frais prévus pour afficher l'écart à la charge du
--    restaurant). Statuts communs en français.
-- 3. restaurant_paniers.uber_devis → livraison_devis (devis retenu, et devis
--    comparés en mode « le moins cher »).
-- 4. webhook_events accepte le fournisseur 'stuart'.
-- 5. Notification 'livraison_bascule' (course passée à l'autre prestataire).
-- 6. restaurant_a_traiter() lit les colonnes communes.
--
-- Rien ne change pour les établissements sans prestataire connecté. Les clés
-- du jsonb restaurant_etablissements.livraison (frais_mode 'uber',
-- uber_ajustement, uber_creation, uber_avance_minutes) gardent leur nom et
-- valent désormais pour les deux prestataires ; 'stuart' s'ajoute aux modes
-- d'expédition, avec choix_prestataire (priorite | moins_cher) et
-- stuart_colis (taille du colis Stuart).
-- ============================================================================

-- 1. Comptes Stuart -----------------------------------------------------------------
create table if not exists public.restaurant_stuart (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  -- { client_id, client_secret } chiffré.
  identifiants_chiffres text not null,
  client_id_apercu text check (client_id_apercu is null or char_length(client_id_apercu) <= 40),
  -- Environnement de test (api.sandbox.stuart.com) ou production
  -- (api.stuart.com) : les identifiants de l'un ne marchent pas sur l'autre.
  mode_test boolean not null default true,
  -- Jeton d'accès (1 mois) chiffré, réutilisé jusqu'à peu avant son expiration.
  jeton_chiffre text,
  jeton_expire_le timestamptz,
  jeton_demande_le timestamptz,
  -- Téléphone de retrait donné au livreur (format international).
  telephone_retrait text not null check (telephone_retrait ~ '^\+[0-9]{6,16}$'),
  -- Abonnement webhook v3 créé par AkilAI (POST /v2/webhooks) : identifiant
  -- Stuart et clé partagée envoyée par Stuart dans l'en-tête
  -- X-Akilai-Webhook-Key (chiffrée).
  webhook_id text check (webhook_id is null or char_length(webhook_id) <= 40),
  webhook_cle_chiffree text,
  webhook_erreur text check (webhook_erreur is null or char_length(webhook_erreur) <= 300),
  statut text not null default 'connecte' check (statut in ('connecte', 'erreur')),
  derniere_erreur text check (derniere_erreur is null or char_length(derniere_erreur) <= 300),
  verifie_le timestamptz,
  dernier_webhook_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (etablissement_id)
);
create index if not exists restaurant_stuart_gestionnaire_idx on public.restaurant_stuart (gestionnaire_id);

alter table public.restaurant_stuart enable row level security;
revoke all on table public.restaurant_stuart from public, anon, authenticated;
grant all on table public.restaurant_stuart to service_role;
comment on table public.restaurant_stuart is
  'Compte Stuart de chaque établissement (identifiants, jeton et clé du webhook chiffrés). Serveur seulement : jamais lu par le navigateur.';

-- 2. Commandes : colonnes communes de la course ------------------------------------
alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_uber_statut_check;
drop index if exists public.restaurant_commandes_uber_delivery_idx;
drop index if exists public.restaurant_commandes_uber_a_traiter_idx;

alter table public.restaurant_commandes rename column uber_statut to livraison_statut;
alter table public.restaurant_commandes rename column uber_delivery_id to livraison_id;
alter table public.restaurant_commandes rename column uber_quote_id to livraison_devis_id;
alter table public.restaurant_commandes rename column uber_devis_expire_le to livraison_devis_expire_le;
alter table public.restaurant_commandes rename column uber_tracking_url to livraison_suivi_url;
alter table public.restaurant_commandes rename column uber_frais to livraison_frais;
alter table public.restaurant_commandes rename column uber_devise to livraison_devise;
alter table public.restaurant_commandes rename column uber_mode_test to livraison_mode_test;
alter table public.restaurant_commandes rename column uber_livreur to livraison_livreur;
alter table public.restaurant_commandes rename column uber_retrait_eta to livraison_retrait_eta;
alter table public.restaurant_commandes rename column uber_livraison_eta to livraison_arrivee_eta;
alter table public.restaurant_commandes rename column uber_creation_prevue_le to livraison_creation_prevue_le;
alter table public.restaurant_commandes rename column uber_tentatives to livraison_tentatives;
alter table public.restaurant_commandes rename column uber_prochain_essai_le to livraison_prochain_essai_le;
alter table public.restaurant_commandes rename column uber_prochaine_verif_le to livraison_prochaine_verif_le;
alter table public.restaurant_commandes rename column uber_erreur to livraison_erreur;
alter table public.restaurant_commandes rename column uber_annulee_par_restaurant to livraison_annulee_par_restaurant;
alter table public.restaurant_commandes rename column uber_maj_le to livraison_maj_le;

-- Noms des contraintes alignés sur les nouvelles colonnes.
alter table public.restaurant_commandes rename constraint restaurant_commandes_uber_delivery_id_check to restaurant_commandes_livraison_id_check;
alter table public.restaurant_commandes rename constraint restaurant_commandes_uber_devise_check to restaurant_commandes_livraison_devise_check;
alter table public.restaurant_commandes rename constraint restaurant_commandes_uber_erreur_check to restaurant_commandes_livraison_erreur_check;
alter table public.restaurant_commandes rename constraint restaurant_commandes_uber_frais_check to restaurant_commandes_livraison_frais_check;
alter table public.restaurant_commandes rename constraint restaurant_commandes_uber_livreur_check to restaurant_commandes_livraison_livreur_check;
alter table public.restaurant_commandes rename constraint restaurant_commandes_uber_quote_id_check to restaurant_commandes_livraison_devis_id_check;
alter table public.restaurant_commandes rename constraint restaurant_commandes_uber_tentatives_check to restaurant_commandes_livraison_tentatives_check;
alter table public.restaurant_commandes rename constraint restaurant_commandes_uber_tracking_url_check to restaurant_commandes_livraison_suivi_url_check;

-- Statuts communs (anciens statuts Uber convertis, s'il y en avait).
update public.restaurant_commandes set livraison_statut = case livraison_statut
    when 'pending' then 'recherche' when 'pickup' then 'vers_restaurant' when 'pickup_complete' then 'recuperee'
    when 'dropoff' then 'vers_client' when 'delivered' then 'livree' when 'canceled' then 'annulee' when 'returned' then 'retournee'
    else livraison_statut end
  where livraison_statut is not null;
alter table public.restaurant_commandes add constraint restaurant_commandes_livraison_statut_check
  check (livraison_statut is null or livraison_statut in (
    'a_creer', 'creation', 'erreur', 'echec',
    'recherche', 'vers_restaurant', 'recuperee', 'vers_client', 'livree', 'annulee', 'retournee'));

alter table public.restaurant_commandes
  add column if not exists livraison_prestataire text check (livraison_prestataire is null or livraison_prestataire in ('uber_direct', 'stuart')),
  -- Stuart : identifiant du job (la course porte l'identifiant de la
  -- livraison dans livraison_id, comme dans les webhooks v3).
  add column if not exists livraison_job_id text check (livraison_job_id is null or char_length(livraison_job_id) <= 40),
  -- Référence envoyée au prestataire (client_reference Stuart), stable
  -- entre les essais d'une même création.
  add column if not exists livraison_reference text check (livraison_reference is null or char_length(livraison_reference) <= 40),
  add column if not exists livraison_creations integer not null default 0 check (livraison_creations between 0 and 50),
  -- Coût prévu chez le premier prestataire (devis) : écart affiché si la
  -- course passe chez l'autre prestataire (à la charge du restaurant).
  add column if not exists livraison_frais_prevus numeric(12, 2) check (livraison_frais_prevus is null or livraison_frais_prevus >= 0),
  add column if not exists livraison_bascule_de text check (livraison_bascule_de is null or livraison_bascule_de in ('uber_direct', 'stuart')),
  add column if not exists livraison_bascule_le timestamptz;

update public.restaurant_commandes set livraison_prestataire = 'uber_direct'
  where livraison_prestataire is null and livraison_statut is not null;

create unique index if not exists restaurant_commandes_livraison_id_idx
  on public.restaurant_commandes (livraison_prestataire, livraison_id) where livraison_id is not null;
create index if not exists restaurant_commandes_livraison_a_traiter_idx
  on public.restaurant_commandes (livraison_statut)
  where livraison_statut in ('a_creer', 'erreur', 'recherche', 'vers_restaurant', 'recuperee', 'vers_client');

comment on column public.restaurant_commandes.livraison_statut is
  'Course chez un prestataire connecté (Uber Direct, Stuart) : statuts communs AkilAI. Null sans prestataire.';

-- 3. Paniers : devis retenu -----------------------------------------------------------
alter table public.restaurant_paniers rename column uber_devis to livraison_devis;
alter table public.restaurant_paniers rename constraint restaurant_paniers_uber_devis_check to restaurant_paniers_livraison_devis_check;

-- 4. Webhooks Stuart ----------------------------------------------------------------
alter table public.webhook_events drop constraint if exists webhook_events_fournisseur_check;
alter table public.webhook_events add constraint webhook_events_fournisseur_check
  check (fournisseur = any (array['twilio', 'meta', 'meta_social', 'hubrise', 'uber_direct', 'stuart']));

-- 5. Notifications --------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type = any (array['reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur', 'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause', 'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee', 'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee', 'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande', 'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur', 'caisse_erreur', 'commande_caisse_attente', 'livraison_erreur', 'livraison_bascule']));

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
      -- Prestataires de livraison (Uber Direct, Stuart) : course à créer à
      -- l'heure prévue, nouvel essai, ou relecture d'une course en cours
      -- (filet si un webhook manque).
      or exists (
           select 1 from public.restaurant_commandes c
            where (c.livraison_statut = 'a_creer' and c.livraison_creation_prevue_le is not null and c.livraison_creation_prevue_le <= now())
               or (c.livraison_statut = 'erreur' and coalesce(c.livraison_prochain_essai_le, now()) <= now())
               or (c.livraison_statut = 'creation' and c.livraison_maj_le < now() - interval '5 minutes')
               or (c.livraison_statut in ('recherche', 'vers_restaurant', 'recuperee', 'vers_client')
                   and coalesce(c.livraison_prochaine_verif_le, now()) <= now())
         );
$$;
revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;

-- ---------------------------------------------------------------------------
-- Devis comparés (choix « Le moins cher ») mémorisés sur la commande, pour
-- les afficher sur la carte : [{ prestataire, tarif, devise, erreur }].
-- ---------------------------------------------------------------------------
alter table public.restaurant_commandes
  add column if not exists livraison_devis_compares jsonb
    check (livraison_devis_compares is null or (jsonb_typeof(livraison_devis_compares) = 'array' and jsonb_array_length(livraison_devis_compares) <= 4));
comment on column public.restaurant_commandes.livraison_devis_compares is
  'Devis demandés aux prestataires connectés au récapitulatif (choix « Le moins cher » ou repli) : prestataire, tarif, devise, erreur.';
