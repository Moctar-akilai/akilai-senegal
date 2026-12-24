-- ============================================================================
-- Migration 068 : secteur d'activité verrouillé
-- ============================================================================
-- Le secteur (profils_entreprise.secteur_code / secteur_libelle) se choisit
-- une seule fois (questionnaire d'accueil, ou Profil de l'entreprise pour un
-- compte qui n'en a pas encore). Ensuite, seul un administrateur AkilAI peut
-- le changer, depuis le backoffice, par la fonction changer_secteur_compte().
-- Le déclencheur refuse toute autre modification d'un secteur déjà choisi,
-- même par service_role (défense en profondeur derrière le serveur).
--
-- metier_propose_le : l'admin a proposé le modèle du nouveau secteur aux
-- assistants du compte (bandeau « Appliquer un modèle de métier »).
-- ============================================================================

alter table public.profils_entreprise
  add column if not exists metier_propose_le timestamptz;

create or replace function public.profils_entreprise_secteur_verrouille()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.secteur_code is not null
     and (new.secteur_code is distinct from old.secteur_code or new.secteur_libelle is distinct from old.secteur_libelle)
     and coalesce(current_setting('akilai.changement_secteur', true), '') <> 'admin' then
    raise exception 'Secteur d''activité verrouillé : seul AkilAI peut le changer.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists profils_entreprise_secteur_verrouille on public.profils_entreprise;
create trigger profils_entreprise_secteur_verrouille
  before update on public.profils_entreprise
  for each row execute function public.profils_entreprise_secteur_verrouille();

-- Changement de secteur par un administrateur (backoffice).
create or replace function public.changer_secteur_compte(p_gestionnaire uuid, p_code text, p_libelle text, p_proposer_modele boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('akilai.changement_secteur', 'admin', true);
  insert into public.profils_entreprise (gestionnaire_id, secteur_code, secteur_libelle, metier_propose_le, updated_at)
  values (p_gestionnaire, p_code, p_libelle, case when p_proposer_modele then now() else null end, now())
  on conflict (gestionnaire_id) do update
    set secteur_code = excluded.secteur_code,
        secteur_libelle = excluded.secteur_libelle,
        metier_propose_le = case when p_proposer_modele then now() else profils_entreprise.metier_propose_le end,
        updated_at = now();
  perform set_config('akilai.changement_secteur', '', true);
end;
$$;

revoke execute on function public.changer_secteur_compte(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.changer_secteur_compte(uuid, text, text, boolean) to service_role;
revoke execute on function public.profils_entreprise_secteur_verrouille() from public, anon, authenticated;
