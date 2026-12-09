-- ============================================================================
-- Migration 026 — conversations_whatsapp devient une archive en lecture seule
-- ============================================================================
-- À jouer APRÈS le déploiement du code de la phase 1a (qui écrit dans
-- conversations / messages). Rejoue d'abord la migration des données pour
-- reprendre les messages écrits par l'ancien code entre la migration 025 et
-- le déploiement (sans doublon : ancien_id et identifiant_fournisseur sont
-- uniques), puis interdit toute écriture dans l'ancienne table.
-- La table reste lisible (service_role, et authenticated sur ses propres
-- lignes) comme archive.
-- ============================================================================

select public.migrer_conversations_whatsapp();

revoke insert, update, delete, truncate on public.conversations_whatsapp from service_role, authenticated, anon;

create or replace function public.refuser_ecriture_archive()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'conversations_whatsapp est une archive en lecture seule (utiliser conversations / messages)';
end;
$$;
revoke execute on function public.refuser_ecriture_archive() from public, anon, authenticated;

drop trigger if exists conversations_whatsapp_lecture_seule on public.conversations_whatsapp;
create trigger conversations_whatsapp_lecture_seule
  before insert or update or delete on public.conversations_whatsapp
  for each statement execute function public.refuser_ecriture_archive();

comment on table public.conversations_whatsapp is
  'Archive en lecture seule (migration 026). Données reprises dans conversations / messages (messages.ancien_id).';
