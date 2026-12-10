-- ============================================================================
-- Suppression COMPLÈTE du compte de démonstration de l'examen Meta
-- (meta-review@akilai.sn) et de toutes ses données, fictives ou réelles.
--
-- Une seule commande : supprimer l'utilisateur Auth. Les clés étrangères en
-- cascade (auth.users → profils → parametres_compte, automatisations,
-- channel_accounts, contacts, conversations, messages, comments,
-- notifications, …) emportent tout le reste, y compris les jetons chiffrés
-- d'une vraie Page connectée par les examinateurs.
--
-- Pages réelles : les examinateurs peuvent connecter leur propre Page et leur
-- compte Instagram. Le mieux est de les déconnecter d'abord depuis
-- Paramètres (désabonnement de la Page côté Meta). Sinon, mettre
-- forcer := true : la Page reste abonnée côté Meta, mais ses webhooks seront
-- ignorés (compte inconnu) et son jeton est effacé avec le compte.
--
-- Fichiers : les médias reçus sur une vraie Page sont stockés dans les
-- buckets medias-messages et audios-whatsapp, dossier <id du compte>/. Le
-- SQL ne peut pas les supprimer : le script refuse tant qu'il en reste et
-- indique le dossier à vider (Storage du dashboard Supabase).
--
-- Garde-fous : ne touche qu'à cet e-mail, refuse un compte administrateur.
-- ============================================================================

do $$
declare
  forcer boolean := false; -- true : supprimer même si une vraie Page est encore connectée
  g uuid;
  fichiers integer;
begin
  select id into g from auth.users where email = 'meta-review@akilai.sn';
  if g is null then
    raise notice 'Compte de démo déjà supprimé.';
    return;
  end if;
  if exists (select 1 from public.profils where id = g and est_admin) then
    raise exception 'Refus : ce compte est administrateur.';
  end if;
  if not forcer and exists (select 1 from public.channel_accounts where gestionnaire_id = g and jeton_chiffre is not null) then
    raise exception 'Une vraie Page est connectée à ce compte : la déconnecter d''abord depuis ses Paramètres, ou relancer avec forcer := true.';
  end if;
  select count(*) into fichiers
    from storage.objects
   where bucket_id in ('medias-messages', 'audios-whatsapp')
     and name like g::text || '/%';
  if fichiers > 0 then
    raise exception 'Refus : % fichier(s) reçu(s) restent dans les buckets medias-messages et audios-whatsapp, dossier %/ : les supprimer d''abord depuis le Storage.', fichiers, g;
  end if;
  delete from auth.users where id = g;
  raise notice 'Compte de démo % et toutes ses données supprimés.', g;
end $$;
