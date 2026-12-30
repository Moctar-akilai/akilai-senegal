-- ============================================================================
-- Migration 084 : une formule d'abonnement par métier, une seule facture.
--
-- parametres_compte.plan reste la formule principale. Un compte qui a un
-- deuxième métier (ex. Restaurant + Commerce) reçoit une formule en plus :
-- la facture du mois porte l'abonnement de chaque formule et les commandes de
-- chaque métier au prix de SA formule. Une formule au plus par famille.
-- ============================================================================
create table if not exists public.formules_supplementaires (
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  offre_code text not null references public.offres_abonnement(code) on update cascade,
  -- Famille recopiée de l'offre : une seule formule par famille.
  famille text not null check (famille in ('restaurant', 'commerce')),
  ajoutee_le timestamptz not null default now(),
  ajoutee_par uuid,
  primary key (gestionnaire_id, famille)
);
create index if not exists formules_supplementaires_offre_idx on public.formules_supplementaires (offre_code);
alter table public.formules_supplementaires enable row level security;
-- Backoffice et serveur seulement : le client voit ses formules par la page Abonnement.
revoke all on public.formules_supplementaires from anon, authenticated;
grant all on public.formules_supplementaires to service_role;

-- Formules facturées (formule principale comprise) : sert à savoir si le
-- prorata d'une formule ajoutée en cours de mois reste à facturer.
alter table public.factures_abonnement add column if not exists offres_codes text[] not null default '{}'::text[];

-- Métier renvoyé avec chaque commande : chacune est comptée au prix de sa formule.
drop function if exists public.commandes_facturables(uuid, timestamptz, timestamptz, text);
create function public.commandes_facturables(p_gestionnaire uuid, p_debut timestamptz, p_fin timestamptz, p_metier text default null)
returns table (commande_id uuid, etablissement_id uuid, compte_le timestamptz, metier text)
language sql
stable
security definer
set search_path to ''
as $$
  select c.id, c.etablissement_id, least(c.acceptee_le, c.payee_le) as compte_le, c.metier
    from public.restaurant_commandes c
   where c.gestionnaire_id = p_gestionnaire
     and (p_metier is null or c.metier = p_metier)
     and not c.demonstration
     and c.statut not in ('refusee', 'annulee', 'attente_paiement')
     and c.rembourse_le is null
     and coalesce(c.paiement_statut, '') not in ('remboursee', 'a_rembourser')
     and coalesce(c.acceptee_le, c.payee_le) is not null
     and least(c.acceptee_le, c.payee_le) >= p_debut
     and least(c.acceptee_le, c.payee_le) < p_fin
     and not exists (select 1 from public.commandes_facturees f where f.commande_id = c.id);
$$;
revoke execute on function public.commandes_facturables(uuid, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.commandes_facturables(uuid, timestamptz, timestamptz, text) to service_role;

drop function if exists public.figer_commandes_facturees(uuid, timestamptz, timestamptz, text);
create function public.figer_commandes_facturees(p_facture uuid, p_debut timestamptz, p_fin timestamptz, p_metier text default null)
returns table (etablissement_id uuid, nombre bigint, metier text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_g uuid;
begin
  select gestionnaire_id into v_g from public.factures_abonnement where id = p_facture;
  if v_g is null then
    return;
  end if;
  insert into public.commandes_facturees (commande_id, facture_id)
  select f.commande_id, p_facture from public.commandes_facturables(v_g, p_debut, p_fin, p_metier) f
  on conflict (commande_id) do nothing;
  -- Commandes de ce métier rattachées à la facture.
  return query
    select c.etablissement_id, count(*)::bigint, c.metier
      from public.commandes_facturees cf
      join public.restaurant_commandes c on c.id = cf.commande_id
     where cf.facture_id = p_facture and (p_metier is null or c.metier = p_metier)
     group by c.etablissement_id, c.metier;
end;
$$;
revoke execute on function public.figer_commandes_facturees(uuid, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.figer_commandes_facturees(uuid, timestamptz, timestamptz, text) to service_role;
