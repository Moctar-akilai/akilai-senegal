-- ============================================================================
-- Migration 082 : socle commun Restaurant / Commerce (étape C0 du module
-- « Commerce et e-commerce »), sans changement visible.
--
-- 1. metier (restaurant | commerce) sur les établissements et les commandes,
--    « restaurant » pour tout l'existant, figé ensuite.
-- 2. Un numéro WhatsApp sert des restaurants ou des boutiques, jamais les deux.
-- 3. Module à la carte « commerce » (backoffice seulement).
-- 4. Formule « Commerce » (valeurs provisoires identiques au Restaurant, non
--    proposée tant que le module n'est pas ouvert).
-- 5. Commandes facturables séparées par métier.
--
-- Les tables gardent leur nom (restaurant_*) : leurs droits et leurs policies
-- ne changent pas.
-- ============================================================================

-- 1. Métier -------------------------------------------------------------------
alter table public.restaurant_etablissements
  add column if not exists metier text not null default 'restaurant';
alter table public.restaurant_etablissements drop constraint if exists restaurant_etablissements_metier_check;
alter table public.restaurant_etablissements
  add constraint restaurant_etablissements_metier_check check (metier in ('restaurant', 'commerce'));

alter table public.restaurant_commandes
  add column if not exists metier text not null default 'restaurant';
alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_metier_check;
alter table public.restaurant_commandes
  add constraint restaurant_commandes_metier_check check (metier in ('restaurant', 'commerce'));

-- Le métier d'une commande est toujours celui de son établissement ; il reste
-- connu si l'établissement est supprimé (facturation).
create or replace function public.restaurant_commandes_metier()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Le métier d''une commande ne change pas.' using errcode = '42501';
  end if;
  select e.metier into new.metier from public.restaurant_etablissements e where e.id = new.etablissement_id;
  new.metier := coalesce(new.metier, 'restaurant');
  return new;
end;
$$;
revoke execute on function public.restaurant_commandes_metier() from public, anon, authenticated;

drop trigger if exists restaurant_commandes_metier_insertion on public.restaurant_commandes;
create trigger restaurant_commandes_metier_insertion
  before insert on public.restaurant_commandes
  for each row execute function public.restaurant_commandes_metier();
drop trigger if exists restaurant_commandes_metier_fige on public.restaurant_commandes;
create trigger restaurant_commandes_metier_fige
  before update of metier on public.restaurant_commandes
  for each row when (old.metier is distinct from new.metier)
  execute function public.restaurant_commandes_metier();

-- 2. Un numéro = un seul métier, métier d'un établissement figé ----------------
create or replace function public.restaurant_etablissements_metier()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if tg_op = 'UPDATE' and new.metier is distinct from old.metier then
    raise exception 'Le métier d''un établissement ne change pas.' using errcode = '42501';
  end if;
  if new.channel_account_id is not null then
    -- Deux enregistrements simultanés sur le même numéro passent l'un après l'autre.
    perform pg_advisory_xact_lock(hashtextextended('metier_numero:' || new.channel_account_id::text, 0));
    if exists (
      select 1 from public.restaurant_etablissements e
       where e.channel_account_id = new.channel_account_id
         and e.id <> new.id
         and e.metier <> new.metier
    ) then
      raise exception 'Ce numéro WhatsApp sert déjà un autre métier.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.restaurant_etablissements_metier() from public, anon, authenticated;

drop trigger if exists restaurant_etablissements_metier_controle on public.restaurant_etablissements;
create trigger restaurant_etablissements_metier_controle
  before insert or update of metier, channel_account_id on public.restaurant_etablissements
  for each row execute function public.restaurant_etablissements_metier();

-- 3. Module à la carte ----------------------------------------------------------
alter table public.parametres_compte drop constraint if exists parametres_compte_modules_actifs_check;
alter table public.parametres_compte
  add constraint parametres_compte_modules_actifs_check
  check (modules_actifs <@ array['publication', 'restaurant', 'commerce']::text[]);

-- 4. Formule Commerce -------------------------------------------------------------
alter table public.offres_abonnement drop constraint if exists offres_abonnement_famille_check;
alter table public.offres_abonnement
  add constraint offres_abonnement_famille_check check (famille in ('assistant', 'restaurant', 'commerce'));
insert into public.offres_abonnement (code, nom, famille, description, prix_mensuel_xof, prix_mensuel_eur, prix_commande_xof, prix_commande_eur, actif, ordre) values
  ('Commerce', 'Commerce', 'commerce', 'Module Commerce et e-commerce : abonnement mensuel et part par commande prise via AkilAI', 25000, 49.99, 300, 0.83, false, 50)
on conflict (code) do nothing;

-- 5. Commandes facturables par métier ----------------------------------------------
-- p_metier null = tous les métiers (appels sans ce paramètre inchangés).
drop function if exists public.figer_commandes_facturees(uuid, timestamptz, timestamptz);
drop function if exists public.commandes_facturables(uuid, timestamptz, timestamptz);

create or replace function public.commandes_facturables(p_gestionnaire uuid, p_debut timestamptz, p_fin timestamptz, p_metier text default null)
returns table (commande_id uuid, etablissement_id uuid, compte_le timestamptz)
language sql
stable
security definer
set search_path to ''
as $$
  select c.id, c.etablissement_id, least(c.acceptee_le, c.payee_le) as compte_le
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

create or replace function public.figer_commandes_facturees(p_facture uuid, p_debut timestamptz, p_fin timestamptz, p_metier text default null)
returns table (etablissement_id uuid, nombre bigint)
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
  return query
    select c.etablissement_id, count(*)::bigint
      from public.commandes_facturees cf
      join public.restaurant_commandes c on c.id = cf.commande_id
     where cf.facture_id = p_facture
     group by c.etablissement_id;
end;
$$;
revoke execute on function public.figer_commandes_facturees(uuid, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.figer_commandes_facturees(uuid, timestamptz, timestamptz, text) to service_role;
