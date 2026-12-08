-- ============================================================
-- Migration 012 — WhatsApp Embedded Signup
-- AkilAI Sénégal
--
-- RECONSTITUÉE le 8 décembre 2026 à partir de
-- supabase_migrations.schema_migrations (version 20260902153837) : ce fichier
-- manquait dans le dépôt alors que la migration a été appliquée en prod.
-- Déjà appliquée : ne pas la rejouer.
-- ============================================================

alter table public.parametres_compte
  add column whatsapp_waba_id text,
  add column whatsapp_phone_number_id text,
  add column whatsapp_mode_connexion text not null default 'manuel'
    check (whatsapp_mode_connexion in ('manuel', 'embedded_signup'));

comment on column public.parametres_compte.whatsapp_waba_id is
  'WhatsApp Business Account ID Meta, renseigné automatiquement une fois le flow Embedded Signup terminé (mode embedded_signup). Null en mode manuel.';
comment on column public.parametres_compte.whatsapp_phone_number_id is
  'Phone Number ID Meta associé au numéro WhatsApp Business connecté via Embedded Signup. Null en mode manuel.';
comment on column public.parametres_compte.whatsapp_mode_connexion is
  'Comment numero_whatsapp a été configuré : ''manuel'' (saisi à la main, comportement historique) ou ''embedded_signup'' (WhatsApp Embedded Signup via Twilio Tech Provider, mode coexistence). numero_whatsapp reste la colonne utilisée par le webhook dans les deux cas.';
