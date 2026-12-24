-- Migration 069 : un assistant = un métier, métiers ouverts sur le compte,
-- collaboration entre assistants.
--
-- Correction de la migration 068 : chaque assistant garde SON métier
-- (automatisations.metier_code), fixé à la création puis verrouillé ; seul un
-- administrateur le change. Le secteur du compte reste le métier principal ;
-- l'admin peut ouvrir d'autres métiers (profils_entreprise.metiers_supplementaires).
-- Les assistants existants gardent leur metier_code (aucune donnée écrasée ;
-- un assistant sans métier reste sans métier jusqu'à ce qu'un modèle lui
-- soit appliqué).

-- 1. Métiers ouverts sur le compte (en plus du secteur principal).
alter table public.profils_entreprise
  add column if not exists metiers_supplementaires text[] not null default '{}';

alter table public.profils_entreprise
  drop constraint if exists profils_entreprise_metiers_supplementaires_max;
alter table public.profils_entreprise
  add constraint profils_entreprise_metiers_supplementaires_max check (cardinality(metiers_supplementaires) <= 20);

-- Secteur ET métiers ouverts : modifiables seulement par un administrateur.
create or replace function public.profils_entreprise_secteur_verrouille()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if coalesce(current_setting('akilai.changement_secteur', true), '') <> 'admin' then
    if old.secteur_code is not null
       and (new.secteur_code is distinct from old.secteur_code or new.secteur_libelle is distinct from old.secteur_libelle) then
      raise exception 'Secteur d''activité verrouillé : seul AkilAI peut le changer.' using errcode = 'P0001';
    end if;
    if new.metiers_supplementaires is distinct from old.metiers_supplementaires then
      raise exception 'Métiers du compte verrouillés : seul AkilAI peut les changer.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.profils_entreprise_secteur_verrouille() from public, anon, authenticated;

-- 2. Métier de chaque assistant : verrouillé une fois fixé.
alter table public.automatisations
  add column if not exists metier_propose_le timestamptz,
  add column if not exists collaboration_active boolean not null default true,
  add column if not exists collaboration_description text;

alter table public.automatisations drop constraint if exists automatisations_collaboration_description_longueur;
alter table public.automatisations
  add constraint automatisations_collaboration_description_longueur check (collaboration_description is null or char_length(collaboration_description) <= 200);

create or replace function public.automatisations_metier_verrouille()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if old.metier_code is not null
     and new.metier_code is distinct from old.metier_code
     and coalesce(current_setting('akilai.changement_metier', true), '') <> 'admin' then
    raise exception 'Métier de l''assistant verrouillé : seul AkilAI peut le changer.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.automatisations_metier_verrouille() from public, anon, authenticated;

drop trigger if exists automatisations_metier_verrouille on public.automatisations;
create trigger automatisations_metier_verrouille
  before update on public.automatisations
  for each row execute function public.automatisations_metier_verrouille();

-- 3. Option « Collaboration entre assistants » (désactivée par défaut).
alter table public.parametres_compte
  add column if not exists collaboration_assistants boolean not null default false;

-- 4. Fonctions d'administration (service_role seulement).

-- Change le secteur (métier principal). L'ancien secteur, s'il est encore
-- utilisé par un assistant, reste ouvert (ajouté aux métiers
-- supplémentaires) : aucun assistant ne perd son métier.
drop function if exists public.changer_secteur_compte(uuid, text, text, boolean);
create or replace function public.changer_secteur_compte(p_gestionnaire uuid, p_code text, p_libelle text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_ancien text;
  v_supp text[];
begin
  perform set_config('akilai.changement_secteur', 'admin', true);
  select secteur_code, metiers_supplementaires into v_ancien, v_supp
    from profils_entreprise where gestionnaire_id = p_gestionnaire;
  v_supp := coalesce(v_supp, '{}');
  if v_ancien is not null and v_ancien <> p_code
     and exists (select 1 from automatisations where gestionnaire_id = p_gestionnaire and metier_code = v_ancien)
     and not (v_ancien = any(v_supp)) then
    v_supp := v_supp || v_ancien;
  end if;
  v_supp := array_remove(v_supp, p_code);
  insert into profils_entreprise (gestionnaire_id, secteur_code, secteur_libelle, metiers_supplementaires)
  values (p_gestionnaire, p_code, p_libelle, v_supp)
  on conflict (gestionnaire_id) do update
    set secteur_code = excluded.secteur_code,
        secteur_libelle = excluded.secteur_libelle,
        metiers_supplementaires = excluded.metiers_supplementaires,
        updated_at = now();
  perform set_config('akilai.changement_secteur', '', true);
end;
$$;
revoke execute on function public.changer_secteur_compte(uuid, text, text) from public, anon, authenticated;
grant execute on function public.changer_secteur_compte(uuid, text, text) to service_role;

-- Remplace la liste des métiers supplémentaires (contrôles faits par le
-- serveur : retrait refusé si un assistant utilise le métier).
create or replace function public.modifier_metiers_compte(p_gestionnaire uuid, p_metiers text[])
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform set_config('akilai.changement_secteur', 'admin', true);
  insert into profils_entreprise (gestionnaire_id, metiers_supplementaires)
  values (p_gestionnaire, coalesce(p_metiers, '{}'))
  on conflict (gestionnaire_id) do update
    set metiers_supplementaires = excluded.metiers_supplementaires, updated_at = now();
  perform set_config('akilai.changement_secteur', '', true);
end;
$$;
revoke execute on function public.modifier_metiers_compte(uuid, text[]) from public, anon, authenticated;
grant execute on function public.modifier_metiers_compte(uuid, text[]) to service_role;

-- Change le métier d'un assistant (administrateur). Option : proposer le
-- nouveau modèle (bandeau « Appliquer un modèle de métier » côté client).
create or replace function public.changer_metier_assistant(p_gestionnaire uuid, p_assistant uuid, p_code text, p_proposer_modele boolean)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_trouve boolean;
begin
  perform set_config('akilai.changement_metier', 'admin', true);
  update automatisations
     set metier_code = p_code,
         metier_propose_le = case when p_proposer_modele then now() else metier_propose_le end
   where id = p_assistant and gestionnaire_id = p_gestionnaire;
  v_trouve := found;
  perform set_config('akilai.changement_metier', '', true);
  return v_trouve;
end;
$$;
revoke execute on function public.changer_metier_assistant(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.changer_metier_assistant(uuid, uuid, text, boolean) to service_role;

-- 5. Métiers déjà utilisés par des assistants : ouverts sur le compte
-- (assistants existants inchangés).
select set_config('akilai.changement_secteur', 'admin', true);
insert into public.profils_entreprise (gestionnaire_id, metiers_supplementaires)
select a.gestionnaire_id, array_agg(distinct a.metier_code)
  from public.automatisations a
  left join public.profils_entreprise pe on pe.gestionnaire_id = a.gestionnaire_id
 where a.metier_code is not null and a.metier_code is distinct from pe.secteur_code
 group by a.gestionnaire_id
on conflict (gestionnaire_id) do update
  set metiers_supplementaires = array(select distinct unnest(profils_entreprise.metiers_supplementaires || excluded.metiers_supplementaires));
select set_config('akilai.changement_secteur', '', true);

-- 6. Recommandations entre assistants (statistique : envoyées, ouvertes).
create table if not exists public.recommandations_assistants (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  assistant_source_id uuid references public.automatisations(id) on delete set null,
  assistant_cible_id uuid references public.automatisations(id) on delete set null,
  compte_cible_id uuid references public.channel_accounts(id) on delete set null,
  canal_cible text not null check (canal_cible in ('whatsapp', 'instagram', 'messenger')),
  nom_source text not null check (char_length(nom_source) <= 120),
  nom_cible text not null check (char_length(nom_cible) <= 120),
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  demande text check (demande is null or char_length(demande) <= 300),
  lien text not null check (char_length(lien) <= 2000),
  created_at timestamptz not null default now(),
  ouverte_le timestamptz,
  conversation_ouverte_id uuid references public.conversations(id) on delete set null,
  contact_ouvert_id uuid references public.contacts(id) on delete set null
);

create index if not exists recommandations_assistants_gestionnaire_idx on public.recommandations_assistants (gestionnaire_id, created_at desc);
create index if not exists recommandations_assistants_attente_idx on public.recommandations_assistants (compte_cible_id, created_at desc) where ouverte_le is null;

alter table public.recommandations_assistants enable row level security;
revoke all on public.recommandations_assistants from anon, authenticated;
grant select on public.recommandations_assistants to authenticated;
grant all on public.recommandations_assistants to service_role;
drop policy if exists recommandations_assistants_lecture on public.recommandations_assistants;
create policy recommandations_assistants_lecture on public.recommandations_assistants
  for select to authenticated using (gestionnaire_id = auth.uid());
