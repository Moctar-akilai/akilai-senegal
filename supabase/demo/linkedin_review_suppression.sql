-- ============================================================================
-- Suppression COMPLÈTE du compte de démonstration de l'examen LinkedIn
-- (linkedin-review@akilai.sn) et de toutes ses données, jetons LinkedIn
-- compris.
--
-- AVANT de lancer ce script (depuis le compte, sur app.akilai.sn) :
--   1. Paramètres → LinkedIn · page entreprise → « Déconnecter » : AkilAI
--      révoque l'autorisation chez LinkedIn, efface les jetons et l'avatar
--      stocké ;
--   2. Médiathèque : supprimer les images et vidéos importées (le SQL ne peut
--      pas effacer les fichiers du Storage).
--
-- Le script supprime ensuite les publications (et leurs versions,
-- validations, statistiques, envois en cours), puis l'utilisateur Auth : les
-- clés étrangères en cascade emportent profil, paramètres, assistant,
-- channel_accounts (jetons chiffrés compris), notifications, etc.
--
-- Garde-fous : ne touche qu'à cet e-mail, refuse un compte administrateur,
-- refuse tant qu'un compte LinkedIn connecté garde ses jetons (sauf
-- forcer := true : les jetons sont alors effacés avec le compte, mais
-- l'autorisation reste active chez LinkedIn jusqu'à son expiration ; la
-- retirer aussi depuis linkedin.com → Préférences → Services autorisés) et
-- tant que des fichiers restent dans le Storage.
-- ============================================================================

do $$
declare
  forcer boolean := false; -- true : supprimer même si un compte LinkedIn est encore connecté
  g uuid;
  fichiers integer;
begin
  select id into g from auth.users where email = 'linkedin-review@akilai.sn';
  if g is null then
    raise notice 'Compte de démo déjà supprimé.';
    return;
  end if;
  if exists (select 1 from public.profils where id = g and est_admin) then
    raise exception 'Refus : ce compte est administrateur.';
  end if;
  if not forcer and exists (
    select 1 from public.channel_accounts
     where gestionnaire_id = g and (jeton_chiffre is not null or refresh_jeton_chiffre is not null)
  ) then
    raise exception 'Un compte LinkedIn est encore connecté : le déconnecter d''abord depuis Paramètres (révocation chez LinkedIn), ou relancer avec forcer := true.';
  end if;
  select count(*) into fichiers
    from storage.objects
   where bucket_id in ('medias-publication', 'avatars-comptes', 'medias-messages', 'audios-whatsapp')
     and name like g::text || '/%';
  if fichiers > 0 then
    raise exception 'Refus : % fichier(s) restent dans le Storage (buckets medias-publication, avatars-comptes, medias-messages, audios-whatsapp), dossier %/ : les supprimer d''abord (Médiathèque du compte ou Storage du dashboard Supabase).', fichiers, g;
  end if;

  -- Lignes qui référencent le profil sans cascade (auteur, validation).
  delete from public.publications where gestionnaire_id = g;
  delete from public.publication_validations where gestionnaire_id = g or auteur_id = g;
  update public.publications set auteur_id = null where auteur_id = g;
  update public.publications set validee_par = null where validee_par = g;

  -- Jetons effacés explicitement (au cas où forcer := true), puis le compte.
  update public.channel_accounts set jeton_chiffre = null, refresh_jeton_chiffre = null where gestionnaire_id = g;
  delete from auth.users where id = g;
  raise notice 'Compte de démo % et toutes ses données supprimés.', g;
end $$;
