-- ============================================================================
-- Migration 047 — AkilAI Connect, étape 1 : HubRise pour le module Restaurant.
--
-- Chaque établissement connecte SON compte HubRise (et donc sa caisse) par
-- OAuth (portée location[orders.write,catalog.read,inventory.read]). Le jeton
-- HubRise n'expire pas : il est chiffré (AES-256-GCM, chiffrement.ts) et
-- n'est jamais lu par le navigateur.
--
-- 1. restaurant_hubrise : une connexion par établissement (serveur seulement :
--    RLS activée, aucune policy ni GRANT client).
-- 2. restaurant_etablissements.menu_source : 'akilai' (défaut) ou 'hubrise'.
-- 3. Correspondance des références du catalogue HubRise (catégories, produits
--    et variantes « skus », listes d'options) dans les tables du menu.
-- 4. restaurant_commandes : envoi à HubRise (identifiant, statut, essais) et
--    statut remonté de la caisse.
-- 5. webhook_events accepte le fournisseur 'hubrise' (callbacks signés).
-- 6. restaurant_a_traiter() : envois à HubRise en attente, synchronisations
--    dues ; plus de refus automatique pour une commande reçue par la caisse.
-- ============================================================================

-- 1. Connexions HubRise -----------------------------------------------------------
create table if not exists public.restaurant_hubrise (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  jeton_chiffre text not null,
  account_id text not null check (char_length(account_id) <= 60),
  account_name text check (account_name is null or char_length(account_name) <= 200),
  location_id text not null check (char_length(location_id) <= 60),
  location_name text check (location_name is null or char_length(location_name) <= 200),
  catalog_id text check (catalog_id is null or char_length(catalog_id) <= 60),
  catalog_name text check (catalog_name is null or char_length(catalog_name) <= 200),
  customer_list_id text check (customer_list_id is null or char_length(customer_list_id) <= 60),
  customer_list_name text check (customer_list_name is null or char_length(customer_list_name) <= 200),
  devise text check (devise is null or char_length(devise) = 3),
  fuseau text check (fuseau is null or char_length(fuseau) <= 60),
  -- 'a_reconnecter' : HubRise refuse le jeton (401 : déconnexion, blocage,
  -- abonnement suspendu). Voir « Token Invalidity » dans la doc HubRise.
  statut text not null default 'connecte' check (statut in ('connecte', 'a_reconnecter')),
  echec_le timestamptz,
  derniere_erreur text check (derniere_erreur is null or char_length(derniere_erreur) <= 300),
  callback_actif boolean not null default false,
  envoyer_commandes boolean not null default true,
  -- Synchronisation du catalogue (source du menu = hubrise).
  synchro_statut text check (synchro_statut is null or synchro_statut in ('ok', 'erreur')),
  synchro_erreur text check (synchro_erreur is null or char_length(synchro_erreur) <= 300),
  synchro_resume jsonb not null default '{}'::jsonb check (jsonb_typeof(synchro_resume) = 'object'),
  derniere_synchro_le timestamptz,
  prochaine_synchro_le timestamptz,
  catalogue_empreinte text,
  inventaire_empreinte text,
  -- Frais de livraison du catalogue HubRise (charge de type « delivery »).
  charge_livraison_ref text check (charge_livraison_ref is null or char_length(charge_livraison_ref) <= 120),
  charge_livraison_nom text check (charge_livraison_nom is null or char_length(charge_livraison_nom) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (etablissement_id)
);
create index if not exists restaurant_hubrise_gestionnaire_idx on public.restaurant_hubrise (gestionnaire_id);
create index if not exists restaurant_hubrise_location_idx on public.restaurant_hubrise (location_id);
create index if not exists restaurant_hubrise_synchro_idx on public.restaurant_hubrise (prochaine_synchro_le) where statut = 'connecte';

alter table public.restaurant_hubrise enable row level security;
revoke all on table public.restaurant_hubrise from public, anon, authenticated;
grant all on table public.restaurant_hubrise to service_role;
comment on table public.restaurant_hubrise is
  'Connexion HubRise de chaque établissement (jeton chiffré). Serveur seulement : jamais lue par le navigateur.';

-- 2. Source du menu ---------------------------------------------------------------
alter table public.restaurant_etablissements
  add column if not exists menu_source text not null default 'akilai' check (menu_source in ('akilai', 'hubrise'));

-- 3. Références HubRise dans le menu ------------------------------------------------
-- Clé stable de l'élément chez HubRise (ref, sinon id) : sert à mettre à jour
-- sans recréer, et à renvoyer les bonnes références dans les commandes.
alter table public.restaurant_categories
  add column if not exists hubrise_cle text check (hubrise_cle is null or char_length(hubrise_cle) <= 200);
create unique index if not exists restaurant_categories_hubrise_idx
  on public.restaurant_categories (etablissement_id, hubrise_cle) where hubrise_cle is not null;

alter table public.restaurant_produits
  add column if not exists hubrise_cle text check (hubrise_cle is null or char_length(hubrise_cle) <= 300),
  add column if not exists hubrise_produit_ref text check (hubrise_produit_ref is null or char_length(hubrise_produit_ref) <= 120),
  add column if not exists hubrise_produit_nom text check (hubrise_produit_nom is null or char_length(hubrise_produit_nom) <= 200),
  add column if not exists hubrise_sku_ref text check (hubrise_sku_ref is null or char_length(hubrise_sku_ref) <= 120),
  add column if not exists hubrise_sku_nom text check (hubrise_sku_nom is null or char_length(hubrise_sku_nom) <= 200),
  -- Champs fournis par la caisse (verrouillés dans AkilAI) : nom, prix,
  -- categorie, options, tva, description, allergenes.
  add column if not exists geres_par_caisse text[] not null default '{}'::text[]
    check (geres_par_caisse <@ array['nom', 'prix', 'categorie', 'options', 'tva', 'description', 'allergenes']::text[]),
  -- Rupture posée par l'inventaire HubRise (levée quand le stock revient) ;
  -- une rupture posée à la main dans AkilAI n'est jamais levée par la caisse.
  add column if not exists rupture_par_caisse boolean not null default false;
create unique index if not exists restaurant_produits_hubrise_idx
  on public.restaurant_produits (etablissement_id, hubrise_cle) where hubrise_cle is not null;

-- Listes d'options HubRise : propres à l'établissement (etablissement_id),
-- options jsonb avec leur « ref ».
alter table public.restaurant_groupes_options
  add column if not exists etablissement_id uuid references public.restaurant_etablissements(id) on delete cascade,
  add column if not exists hubrise_cle text check (hubrise_cle is null or char_length(hubrise_cle) <= 200);
create unique index if not exists restaurant_groupes_options_hubrise_idx
  on public.restaurant_groupes_options (etablissement_id, hubrise_cle) where hubrise_cle is not null;

-- 4. Commandes envoyées à HubRise -------------------------------------------------
alter table public.restaurant_commandes
  add column if not exists hubrise_statut text
    check (hubrise_statut is null or hubrise_statut in ('a_envoyer', 'envoyee', 'erreur', 'echec', 'rejetee')),
  add column if not exists hubrise_order_id text check (hubrise_order_id is null or char_length(hubrise_order_id) <= 60),
  add column if not exists hubrise_tentatives integer not null default 0 check (hubrise_tentatives between 0 and 20),
  add column if not exists hubrise_prochain_essai_le timestamptz,
  add column if not exists hubrise_erreur text check (hubrise_erreur is null or char_length(hubrise_erreur) <= 300),
  -- Statut tel que la caisse l'a envoyé (new, received, accepted…).
  add column if not exists hubrise_statut_caisse text check (hubrise_statut_caisse is null or char_length(hubrise_statut_caisse) <= 40),
  add column if not exists hubrise_envoyee_le timestamptz,
  -- Action faite dans AkilAI que HubRise a refusée (statut non relayé).
  add column if not exists hubrise_relais_erreur text check (hubrise_relais_erreur is null or char_length(hubrise_relais_erreur) <= 300),
  -- Alerte « toujours en attente dans la caisse » (une seule).
  add column if not exists hubrise_alerte_le timestamptz;
create index if not exists restaurant_commandes_hubrise_order_idx
  on public.restaurant_commandes (hubrise_order_id) where hubrise_order_id is not null;
create index if not exists restaurant_commandes_hubrise_envoi_idx
  on public.restaurant_commandes (hubrise_prochain_essai_le) where hubrise_statut in ('a_envoyer', 'erreur');

-- 5. Callbacks HubRise et notifications -------------------------------------------
alter table public.webhook_events drop constraint if exists webhook_events_fournisseur_check;
alter table public.webhook_events add constraint webhook_events_fournisseur_check
  check (fournisseur = any (array['twilio', 'meta', 'meta_social', 'hubrise']));
alter table public.webhook_events drop constraint if exists webhook_events_type_evenement_check;
alter table public.webhook_events add constraint webhook_events_type_evenement_check
  check (type_evenement = any (array['message', 'message_entrant', 'echo', 'statut', 'autre', 'historique', 'contacts', 'compte', 'commentaire', 'retrait', 'caisse']));

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type = any (array['reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur', 'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause', 'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee', 'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee', 'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande', 'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur', 'caisse_erreur', 'commande_caisse_attente']));

-- 6. Tâches automatiques ------------------------------------------------------------
create or replace function public.restaurant_a_traiter()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           -- Refus automatique : jamais pour une commande reçue par la caisse
           -- (la caisse décide ; une alerte unique est envoyée à la place).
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
         );
$$;
revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;
