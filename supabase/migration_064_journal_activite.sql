-- Migration 064 : journal d'activité du compte (actions sensibles : qui,
-- quand, quoi, sur quel élément ; jamais les données de l'élément).
-- Première action journalisée : suppression d'un contact (contact.supprimer),
-- réservée au propriétaire du compte et aux administrateurs.
-- Lecture de ses lignes par le client ; écritures serveur seulement.

create table if not exists public.journal_activite (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  utilisateur_id uuid not null,
  role text not null check (role in ('proprietaire', 'administrateur')),
  action text not null check (char_length(action) between 1 and 60),
  cible_type text not null check (char_length(cible_type) between 1 and 40),
  cible_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists journal_activite_gestionnaire_idx on public.journal_activite (gestionnaire_id, created_at desc);
alter table public.journal_activite enable row level security;
revoke all on public.journal_activite from public, anon, authenticated;
grant select on public.journal_activite to authenticated;
grant all on public.journal_activite to service_role;
drop policy if exists journal_activite_lecture on public.journal_activite;
create policy journal_activite_lecture on public.journal_activite for select to authenticated using (gestionnaire_id = auth.uid());
