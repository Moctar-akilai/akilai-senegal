-- Migration 051 : la prise de commande par l'assistant exige un numéro
-- WhatsApp choisi pour l'établissement.
-- Sans numéro (jamais choisi, ou numéro supprimé : ON DELETE SET NULL), la
-- prise de commande est désactivée : aucun assistant ne reçoit les outils de
-- commande (contrôle aussi fait par le serveur et l'interface).

update public.restaurant_etablissements
   set commandes_actives = false
 where commandes_actives and channel_account_id is null;

create or replace function public.restaurant_commandes_exigent_numero()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.commandes_actives and new.channel_account_id is null then
    new.commandes_actives := false;
  end if;
  return new;
end;
$$;

revoke execute on function public.restaurant_commandes_exigent_numero() from public, anon, authenticated;

drop trigger if exists restaurant_commandes_exigent_numero on public.restaurant_etablissements;
create trigger restaurant_commandes_exigent_numero
  before insert or update of commandes_actives, channel_account_id on public.restaurant_etablissements
  for each row execute function public.restaurant_commandes_exigent_numero();
