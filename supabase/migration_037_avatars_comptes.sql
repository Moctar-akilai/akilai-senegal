-- ============================================================================
-- Migration 037 : avatars des comptes connectés (Facebook, Instagram,
-- LinkedIn, TikTok, YouTube).
--
-- Les URL d'avatar des réseaux sont signées et temporaires (fbcdn, licdn,
-- tiktokcdn) : le serveur télécharge l'image, la réduit en 128 × 128 WEBP et
-- la garde dans le bucket privé « avatars-comptes »
-- ({gestionnaire}/{channel_account}.webp). Le navigateur la reçoit par une
-- URL signée créée côté serveur. Rafraîchie au plus une fois par jour par le
-- job de reprise, et après chaque renouvellement de jeton.
-- ============================================================================

alter table public.channel_accounts
  add column if not exists avatar_chemin text,
  add column if not exists avatar_maj_le timestamptz,
  add column if not exists avatar_erreur text;

comment on column public.channel_accounts.avatar_chemin is 'Avatar stocké (bucket avatars-comptes, 128 × 128 WEBP) ; null = initiales.';
comment on column public.channel_accounts.avatar_maj_le is 'Dernière tentative de rafraîchissement de l''avatar (au plus une par jour) ; null = à faire.';
comment on column public.channel_accounts.avatar_erreur is 'Dernière erreur technique du rafraîchissement de l''avatar (sans secret).';

-- Lecture par le client de ses propres lignes (droits par colonne, RLS
-- existante) : chemin et date seulement.
grant select (avatar_chemin, avatar_maj_le) on public.channel_accounts to authenticated;

-- Bucket privé : aucune policy client, les URL signées sont créées par le
-- serveur (service_role) après vérification du propriétaire.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars-comptes', 'avatars-comptes', false, 524288, array['image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
