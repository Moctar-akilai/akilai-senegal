-- Migration 088 : compléter une commande ni payée ni acceptée (« je veux
-- rajouter des articles »), Restaurant et Commerce.
-- Panier rouvert depuis cette commande : sa validation met à jour la commande
-- au lieu d'en créer une autre.
alter table public.restaurant_paniers
  add column if not exists commande_reprise_id uuid references public.restaurant_commandes(id) on delete set null;
create index if not exists restaurant_paniers_reprise_idx on public.restaurant_paniers (commande_reprise_id) where commande_reprise_id is not null;

-- Boutique : remplace le stock réservé par une commande, tout ou rien (un
-- article manquant laisse l'ancienne réservation intacte). « ferme » : la
-- commande n'a plus de réservation active (partie, annulée).
create or replace function public.commerce_remplacer_reservation(p_gestionnaire uuid, p_reference uuid, p_articles jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  r jsonb;
begin
  if public.commerce_cloturer_reservation(p_gestionnaire, 'commande', p_reference, 'liberee') = 0 then
    return jsonb_build_object('ok', false, 'ferme', true, 'manquants', '[]'::jsonb);
  end if;
  r := public.commerce_reserver(p_gestionnaire, 'commande', p_reference, p_articles, null);
  if not (r ->> 'ok')::boolean then
    raise exception 'manquants' using errcode = 'AK001';
  end if;
  return r;
exception when sqlstate 'AK001' then
  return r;
end;
$$;
revoke execute on function public.commerce_remplacer_reservation(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commerce_remplacer_reservation(uuid, uuid, jsonb) to service_role;
