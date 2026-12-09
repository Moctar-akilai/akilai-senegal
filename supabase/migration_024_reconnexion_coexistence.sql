-- ============================================================================
-- Migration 024 — Reconnexion d'un numéro en coexistence après déconnexion
-- côté Meta, et synchronisation prise en charge par AkilAI.
--
-- 1. Quand le client déconnecte son numéro depuis l'application WhatsApp
--    Business (webhook account_update PARTNER_REMOVED / ACCOUNT_OFFBOARDED),
--    Meta retire TOUS les partenaires du WABA, Twilio compris. Le Sender
--    Twilio reste affiché ONLINE mais ne reçoit plus rien. À la reconnexion
--    suivante, le Sender doit être réenregistré (supprimé puis recréé dans le
--    même sous-compte) : meta_deconnecte_le + sender_a_reenregistrer.
-- 2. Refus Meta « (#10) Application does not have permission » sur
--    smb_app_data : la synchronisation est traitée par AkilAI (le client
--    n'a rien à refaire) : synchro_prise_en_charge_le.
-- 3. Diagnostic du jeton de l'inscription (type, portées, app, applications
--    abonnées au WABA ; aucun secret) : meta_diagnostic, backoffice seulement
--    (pas de GRANT à authenticated).
-- ============================================================================

alter table public.channel_accounts
  add column if not exists meta_deconnecte_le timestamptz,
  add column if not exists sender_a_reenregistrer boolean not null default false,
  add column if not exists synchro_prise_en_charge_le timestamptz,
  add column if not exists meta_diagnostic jsonb;

-- Lecture client des colonnes utiles à l'affichage (même principe que 022 et
-- 023 : GRANT colonne par colonne). meta_diagnostic reste réservé au serveur.
grant select (meta_deconnecte_le, sender_a_reenregistrer, synchro_prise_en_charge_le)
  on public.channel_accounts to authenticated;
grant select, insert, update, delete on public.channel_accounts to service_role;

comment on column public.channel_accounts.meta_deconnecte_le is
  'Dernière déconnexion signalée par Meta (account_update PARTNER_REMOVED / ACCOUNT_OFFBOARDED).';
comment on column public.channel_accounts.sender_a_reenregistrer is
  'Vrai après une déconnexion Meta : à la reconnexion, le Sender Twilio est supprimé puis recréé dans le même sous-compte.';
comment on column public.channel_accounts.synchro_prise_en_charge_le is
  'smb_app_data refusé par Meta (code 10) : synchronisation traitée par AkilAI, plus de relance côté client.';
comment on column public.channel_accounts.meta_diagnostic is
  'Diagnostic de la dernière inscription (debug_token sans secret, applications abonnées au WABA). Backoffice uniquement.';
