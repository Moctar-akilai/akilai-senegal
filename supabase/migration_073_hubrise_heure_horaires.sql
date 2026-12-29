-- ============================================================================
-- Migration 073 : HubRise, heure définitive, horaires et temps de préparation,
-- modifications de commande faites dans la caisse (audit HubRise, guide
-- d'intégration « Online Ordering Solutions »).
-- Aucune nouvelle table : colonnes ajoutées à des tables existantes, droits
-- inchangés (restaurant_commandes lisible par le client, restaurant_hubrise
-- réservée au serveur).
-- ============================================================================

-- Heure définitive donnée par la caisse (confirmed_time de HubRise) : heure
-- de retrait, de service ou de livraison selon le mode. Elle remplace l'heure
-- estimée par AkilAI dans les messages au client.
alter table public.restaurant_commandes
  add column if not exists heure_confirmee_caisse timestamptz,
  -- Modifications faites dans la caisse (articles ajoutés ou retirés, total,
  -- note du restaurant, code de retrait) : résumé pour l'écran Commandes.
  add column if not exists caisse_modifications jsonb;

-- Point de vente HubRise : horaires d'ouverture, temps de préparation et
-- acceptation des commandes (GET /location, callback location.update).
alter table public.restaurant_hubrise
  -- Vrai : les horaires de commande et le temps de préparation de
  -- l'établissement suivent ceux de la caisse.
  add column if not exists horaires_caisse boolean not null default false,
  add column if not exists location_infos jsonb,
  add column if not exists location_lue_le timestamptz,
  add column if not exists location_erreur text,
  -- Pause des commandes posée par AkilAI parce que la caisse est en pause
  -- (order_acceptance.mode = paused) : levée quand la caisse reprend.
  add column if not exists pause_par_caisse boolean not null default false;
