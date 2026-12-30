-- ============================================================================
-- Migration 080 : brouillon de facture de TEST et prorata du premier mois
-- ----------------------------------------------------------------------------
-- 1. factures_abonnement.test : brouillon de démonstration (PDF et écran),
--    jamais émissible (refus dans emettre_facture_abonnement), jamais visible
--    par le client, sans effet sur la facture réelle du mois (index unique).
-- 2. Prorata : parametres_abonnements.prorata_premier_mois (vrai par défaut) ;
--    parametres_compte.facturation_active_le = date d'activation de la
--    facturation du compte. Le mois de l'activation, l'abonnement est compté
--    au prorata des jours restants et seules les commandes facturables
--    depuis l'activation sont comptées.
-- ============================================================================

alter table public.factures_abonnement add column if not exists test boolean not null default false;
alter table public.factures_abonnement drop constraint if exists factures_abonnement_test_brouillon;
alter table public.factures_abonnement add constraint factures_abonnement_test_brouillon check (not test or statut = 'brouillon');

drop index if exists public.factures_abonnement_periode_idx;
create unique index factures_abonnement_periode_idx
  on public.factures_abonnement (gestionnaire_id, periode)
  where type = 'facture' and statut <> 'annulee' and not test;

drop policy if exists factures_abonnement_lecture on public.factures_abonnement;
create policy factures_abonnement_lecture on public.factures_abonnement
  for select to authenticated
  using (gestionnaire_id = auth.uid() and statut <> 'brouillon' and not test);

create or replace function public.emettre_facture_abonnement(p_facture uuid, p_delai_jours integer)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_annee integer := extract(year from (now() at time zone 'Africa/Dakar'))::integer;
  v_n integer;
  v_numero text;
begin
  perform 1 from public.factures_abonnement where id = p_facture and statut = 'brouillon' and not test for update;
  if not found then
    return null;
  end if;
  insert into public.compteurs_factures (annee, dernier) values (v_annee, 1)
  on conflict (annee) do update set dernier = public.compteurs_factures.dernier + 1
  returning dernier into v_n;
  v_numero := 'AK-' || v_annee || '-' || lpad(v_n::text, 6, '0');
  update public.factures_abonnement
     set numero = v_numero,
         statut = 'emise',
         emise_le = now(),
         echeance_le = now() + make_interval(days => greatest(0, coalesce(p_delai_jours, 0))),
         motifs_brouillon = '{}'::text[]
   where id = p_facture;
  return v_numero;
end;
$$;
revoke execute on function public.emettre_facture_abonnement(uuid, integer) from public, anon, authenticated;
grant execute on function public.emettre_facture_abonnement(uuid, integer) to service_role;

alter table public.parametres_abonnements add column if not exists prorata_premier_mois boolean not null default true;

alter table public.parametres_compte add column if not exists facturation_active_le timestamptz;
update public.parametres_compte set facturation_active_le = now() where facturation_active and facturation_active_le is null;

create or replace function public.parametres_compte_facturation_protegee()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated')
     and (new.plan is distinct from old.plan
          or new.devise_facturation is distinct from old.devise_facturation
          or new.type_client_facturation is distinct from old.type_client_facturation
          or new.numero_tva is distinct from old.numero_tva
          or new.facturation_active is distinct from old.facturation_active
          or new.facturation_active_le is distinct from old.facturation_active_le
          or new.adresse_facturation is distinct from old.adresse_facturation
          or new.restriction_abonnement is distinct from old.restriction_abonnement) then
    raise exception 'Modification réservée à AkilAI.';
  end if;
  return new;
end;
$$;
