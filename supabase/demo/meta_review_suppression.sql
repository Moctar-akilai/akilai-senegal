-- ============================================================================
-- Suppression COMPLÈTE du compte de démonstration de l'examen Meta
-- (meta-review@akilai.sn) et de toutes ses données fictives.
--
-- Une seule commande : supprimer l'utilisateur Auth. Les clés étrangères en
-- cascade (auth.users → profils → parametres_compte, automatisations,
-- channel_accounts, contacts, conversations, messages, comments,
-- notifications, …) emportent tout le reste. Aucun fichier n'a été déposé
-- dans le Storage pour ce compte.
--
-- Garde-fous : ne touche qu'à cet e-mail, refuse un compte administrateur ou
-- un compte qui aurait une vraie Page connectée (ligne avec jeton).
-- ============================================================================

do $$
declare
  g uuid;
begin
  select id into g from auth.users where email = 'meta-review@akilai.sn';
  if g is null then
    raise notice 'Compte de démo déjà supprimé.';
    return;
  end if;
  if exists (select 1 from public.profils where id = g and est_admin) then
    raise exception 'Refus : ce compte est administrateur.';
  end if;
  if exists (select 1 from public.channel_accounts where gestionnaire_id = g and jeton_chiffre is not null) then
    raise exception 'Refus : une vraie Page est connectée à ce compte ; la déconnecter d''abord depuis ses Paramètres.';
  end if;
  delete from auth.users where id = g;
  raise notice 'Compte de démo % et toutes ses données supprimés.', g;
end $$;
