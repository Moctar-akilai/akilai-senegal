-- ============================================================================
-- Migration 040 : réponses rapides de la boîte de réception (refonte, étape 4)
--
-- Textes enregistrés par compte, insérés dans la zone de saisie en tapant « / »
-- ou par un bouton. Gestion dans Paramètres → Réponses rapides.
-- Lecture de ses lignes par le client ; écritures par le serveur seulement
-- (/api/dashboard/write, service_role).
-- ============================================================================

create table if not exists public.reponses_rapides (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  -- Raccourci tapé après « / » : lettres minuscules, chiffres, tirets.
  raccourci text not null check (raccourci ~ '^[a-z0-9][a-z0-9-]{0,29}$'),
  contenu text not null check (char_length(contenu) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (gestionnaire_id, raccourci)
);

comment on table public.reponses_rapides is 'Réponses rapides de la boîte de réception (une liste par compte).';

create index if not exists reponses_rapides_gestionnaire_idx on public.reponses_rapides (gestionnaire_id, raccourci);

alter table public.reponses_rapides enable row level security;

drop policy if exists "reponses_rapides lecture du gestionnaire" on public.reponses_rapides;
create policy "reponses_rapides lecture du gestionnaire" on public.reponses_rapides
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

revoke all on public.reponses_rapides from anon, authenticated;
grant select on public.reponses_rapides to authenticated;
grant select, insert, update, delete on public.reponses_rapides to service_role;
