-- ============================================================================
-- Migration 029 : surveillance des comptes Facebook / Instagram (app AkilAI
-- Social).
--
-- 1. Abonnement des Pages aux webhooks : après chaque abonnement
--    (/{page}/subscribed_apps) puis toutes les 6 h, le serveur relit les
--    champs réellement abonnés pour l'app. Colonnes existantes réutilisées
--    sur la ligne « facebook » :
--      meta_abonnement_le      dernière vérification réussie (tous les champs),
--      meta_abonnement_erreur  champs manquants ou refus de Meta (affiché sur
--                              la carte du client et dans la fiche admin),
--      derniere_verification_le dernière vérification, réussie ou non,
--      meta_diagnostic         champs constatés (sans secret, fiche admin).
--    meta_abonnement_erreur est déjà lisible par le client (GRANT par
--    colonne, migration 028) ; rien d'autre n'est ouvert.
--
-- 2. Alerte admin « aucun message Direct Instagram depuis 7 jours » :
--    nouvelle colonne dernier_entrant_social_le (dernier message privé reçu
--    d'un client, Messenger ou Instagram), réservée au serveur et au
--    backoffice : aucun GRANT à anon / authenticated (les droits du client
--    sur channel_accounts sont donnés colonne par colonne). L'alerte réutilise
--    alerte_surveillance / alerte_surveillance_le et la notification
--    « alerte_numero ».
-- ============================================================================

alter table public.channel_accounts
  add column if not exists dernier_entrant_social_le timestamptz;

comment on column public.channel_accounts.dernier_entrant_social_le is
  'Dernier message privé reçu d''un client (Messenger ou Instagram Direct). Serveur et backoffice seulement.';

-- service_role : droits de table déjà complets ; rappel explicite.
grant select, insert, update, delete on public.channel_accounts to service_role;
