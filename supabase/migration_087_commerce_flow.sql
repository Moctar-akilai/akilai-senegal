-- Migration 087 : menu WhatsApp (Flow) du module Commerce.
-- Un Flow Meta à part de celui du Restaurant : le même numéro peut garder les
-- deux (restaurant_flows n'est jamais modifiée par la boutique).
-- Meta n'accepte qu'une clé publique par numéro : celle du menu Restaurant est
-- réutilisée si elle existe ; cle_* ne sert qu'à un numéro qui n'en a pas.
-- Table réservée au serveur : RLS sans policy, aucun GRANT client.
create table if not exists public.commerce_flows (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  channel_account_id uuid not null unique references public.channel_accounts(id) on delete cascade,
  statut text not null default 'en_cours' check (statut in ('en_cours', 'actif', 'erreur')),
  -- Flow publié (gardé pendant une nouvelle publication) et brouillon.
  flow_id text,
  flow_version integer,
  flow_brouillon_id text,
  -- Premier écran figé à la publication : { rayons: text[] }.
  accueil jsonb,
  erreur text,
  erreur_code integer,
  cle_publique text,
  cle_privee_chiffree text,
  meta_diagnostic jsonb,
  publie_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists commerce_flows_gestionnaire_idx on public.commerce_flows (gestionnaire_id);

alter table public.commerce_flows enable row level security;
revoke all on public.commerce_flows from anon, authenticated;
grant select, insert, update, delete on public.commerce_flows to service_role;
