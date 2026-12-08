-- ============================================================================
-- Migration 023 — Webhooks Meta de la coexistence et synchronisation 24 h
-- ============================================================================
-- Contexte : Twilio ne transmet pas les échos de coexistence (messages tapés
-- dans l'application WhatsApp Business). L'app Meta d'AkilAI s'abonne donc au
-- WABA du client pendant l'Embedded Signup et reçoit les webhooks
-- smb_message_echoes, history, smb_app_state_sync et account_update sur
-- /api/meta/webhook. Meta impose de lancer la synchronisation des contacts
-- et de l'historique (POST /{phone_number_id}/smb_app_data) dans les 24 h
-- suivant l'inscription, sinon le client doit se déconnecter et refaire
-- l'inscription.
--
-- 1. channel_accounts : date de connexion Meta, date limite des 24 h et
--    résultat de chaque appel (abonnement, synchro contacts, synchro
--    historique), avancement de l'import de l'historique. Lecture par le
--    client (GRANT colonne par colonne, comme en 022), écriture serveur.
-- 2. contacts / conversations_whatsapp : marqueur « importe » (contacts et
--    historique venus de l'application WhatsApp Business). Ces tables ont
--    un GRANT SELECT de table pour authenticated (019) : les nouvelles
--    colonnes sont lisibles par le client sur ses propres lignes, sans
--    écriture possible.
-- 3. webhook_events : nouveaux types d'événement Meta.
-- ============================================================================

-- 1. channel_accounts ----------------------------------------------------------

alter table public.channel_accounts
  add column if not exists meta_connecte_le timestamptz,
  add column if not exists meta_synchro_limite_le timestamptz,
  add column if not exists meta_abonnement_le timestamptz,
  add column if not exists meta_abonnement_erreur text,
  add column if not exists synchro_contacts_le timestamptz,
  add column if not exists synchro_contacts_requete text,
  add column if not exists synchro_contacts_erreur text,
  add column if not exists synchro_historique_le timestamptz,
  add column if not exists synchro_historique_requete text,
  add column if not exists synchro_historique_erreur text,
  add column if not exists historique_statut text
    check (historique_statut in ('en_attente', 'en_cours', 'termine', 'refuse')),
  add column if not exists historique_progression smallint
    check (historique_progression between 0 and 100);

comment on column public.channel_accounts.meta_synchro_limite_le is
  'Fin du délai Meta de 24 h pour lancer la synchronisation (smb_app_data) après l''inscription.';

grant select (
  meta_connecte_le, meta_synchro_limite_le, meta_abonnement_le, meta_abonnement_erreur,
  synchro_contacts_le, synchro_contacts_requete, synchro_contacts_erreur,
  synchro_historique_le, synchro_historique_requete, synchro_historique_erreur,
  historique_statut, historique_progression
) on public.channel_accounts to authenticated;

-- 2. Marqueur d'import ------------------------------------------------------------

alter table public.contacts
  add column if not exists importe boolean not null default false;
alter table public.conversations_whatsapp
  add column if not exists importe boolean not null default false;

comment on column public.contacts.importe is
  'Contact créé depuis l''application WhatsApp Business (synchronisation Meta de la coexistence).';
comment on column public.conversations_whatsapp.importe is
  'Message importé de l''historique de l''application WhatsApp Business (webhook Meta history).';

-- 3. Types d'événement webhook ------------------------------------------------

alter table public.webhook_events drop constraint if exists webhook_events_type_evenement_check;
alter table public.webhook_events add constraint webhook_events_type_evenement_check check (
  type_evenement = any (array[
    'message', 'message_entrant', 'echo', 'statut', 'autre',
    'historique', 'contacts', 'compte'
  ])
);

-- 4. Numéros déjà connectés en coexistence avant cette migration : la
--    connexion Meta date de leur création, d'où la limite des 24 h.
update public.channel_accounts
   set meta_connecte_le = created_at,
       meta_synchro_limite_le = created_at + interval '24 hours'
 where canal = 'whatsapp'
   and mode = 'coexistence'
   and meta_connecte_le is null;
