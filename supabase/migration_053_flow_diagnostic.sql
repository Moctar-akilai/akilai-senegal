-- Migration 053 : diagnostic du menu WhatsApp (Flow) chez Meta.
-- restaurant_flows reste réservée au serveur (RLS sans policy, aucun GRANT
-- client) : ces colonnes ne sont jamais lues par le navigateur.
--   flow_brouillon_id : Flow créé chez Meta mais pas publié (réutilisé au
--                       prochain essai au lieu d'en créer un nouveau) ;
--   erreur_code       : code d'erreur Meta (ex. 139002) ;
--   meta_diagnostic   : état lu chez Meta (health_status et validation_errors
--                       du Flow, compte WhatsApp Business, numéro, signature de
--                       la clé publique), sans aucun secret ;
--   diagnostic_le     : date de la dernière lecture.
alter table public.restaurant_flows
  add column if not exists flow_brouillon_id text,
  add column if not exists erreur_code integer,
  add column if not exists meta_diagnostic jsonb,
  add column if not exists diagnostic_le timestamptz;
