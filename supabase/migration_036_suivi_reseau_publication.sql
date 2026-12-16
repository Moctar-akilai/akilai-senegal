-- Migration 036 : dernier état renvoyé par le réseau pour chaque version
-- publiée (TikTok : status et fail_reason de post/publish/status/fetch).
-- Sert au diagnostic (fiche admin, requêtes) et à l'affichage : un envoi
-- n'est jamais montré comme parti sans la réponse du réseau.
-- Pas de nouvelle table : la colonne hérite des droits existants de
-- publication_versions (lecture de ses lignes par le client, écritures
-- serveur). Aucune donnée personnelle ni secret.

alter table public.publication_versions
  add column if not exists suivi_reseau jsonb;

comment on column public.publication_versions.suivi_reseau is
  'Dernier état relu chez le réseau : { statut, raison, releve_le, identifiant }.';
