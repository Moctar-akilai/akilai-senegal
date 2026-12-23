-- ============================================================================
-- Migration 052 : Module Restaurant, R1-d — expérience de commande
--
-- - restaurant_flows : menu WhatsApp (Flow Meta) d'un numéro channel_accounts :
--   identifiant du Flow, clé RSA du point de terminaison (clé privée chiffrée
--   AES-256-GCM), suggestions de départ (ice breakers). Serveur seulement.
-- - restaurant_flow_sessions : jeton du Flow envoyé → conversation et panier.
--   Serveur seulement.
-- - restaurant_etablissements.experience : ton, frais de service par mode,
--   offres (bienvenue, produit offert, codes promo).
-- - restaurant_paniers : établissement choisi par le client, code promo.
-- - restaurant_commandes : frais de service, remise et détail des remises.
-- ============================================================================

create table if not exists public.restaurant_flows (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  channel_account_id uuid not null unique references public.channel_accounts(id) on delete cascade,
  statut text not null default 'non_configure' check (statut in ('non_configure', 'en_cours', 'actif', 'erreur')),
  flow_id text,
  flow_version integer,
  erreur text,
  cle_publique text,
  cle_privee_chiffree text,
  cle_envoyee_le timestamptz,
  publie_le timestamptz,
  suggestions jsonb not null default '["Je veux commander", "Voir le menu", "Vos horaires et adresse"]'::jsonb,
  suggestions_appliquees_le timestamptz,
  suggestions_erreur text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists restaurant_flows_gestionnaire_idx on public.restaurant_flows (gestionnaire_id);

alter table public.restaurant_flows enable row level security;
revoke all on public.restaurant_flows from anon, authenticated;
grant select, insert, update, delete on public.restaurant_flows to service_role;

create table if not exists public.restaurant_flow_sessions (
  jeton text primary key,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  channel_account_id uuid not null references public.channel_accounts(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  expire_le timestamptz not null,
  termine_le timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists restaurant_flow_sessions_conversation_idx on public.restaurant_flow_sessions (conversation_id, created_at desc);

alter table public.restaurant_flow_sessions enable row level security;
revoke all on public.restaurant_flow_sessions from anon, authenticated;
grant select, insert, update, delete on public.restaurant_flow_sessions to service_role;

alter table public.restaurant_etablissements
  add column if not exists experience jsonb not null default '{}'::jsonb;

alter table public.restaurant_paniers
  add column if not exists etablissement_choisi boolean not null default false,
  add column if not exists code_promo text;

alter table public.restaurant_commandes
  add column if not exists frais_service numeric(12, 2) not null default 0,
  add column if not exists remise numeric(12, 2) not null default 0,
  add column if not exists remises jsonb;
