-- ============================================================================
-- Migration 078 : formules d'abonnement configurables (facturation, étape 2)
-- ----------------------------------------------------------------------------
-- Les prix ne sont plus dans le code (src/lib/admin/plans.ts) : une table
-- offres_abonnement, réglée dans le backoffice. parametres_compte.plan garde
-- ses valeurs (« Essentiel », « Croissance », « Pro ») et devient une clé
-- vers offres_abonnement.code (la contrainte CHECK de la migration 014 est
-- remplacée par une clé étrangère : une nouvelle formule n'exige plus de
-- migration). Chaque compte a une devise de facturation (XOF ou EUR).
-- Prix provisoires, modifiables dans /admin/facturation/offres.
-- Aucune valeur fiscale ici (TVA, mentions légales : étape 3, champs à remplir
-- après validation du comptable).
-- ============================================================================

create table if not exists public.offres_abonnement (
  code text primary key check (code ~ '^[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9 _-]{1,39}$'),
  nom text not null check (char_length(nom) between 2 and 60),
  -- assistant : formules par paliers ; restaurant : module Restaurant (part par commande).
  famille text not null check (famille in ('assistant', 'restaurant')),
  description text check (description is null or char_length(description) <= 300),
  -- Prix HT. Une devise sans prix = formule non proposée dans cette devise.
  prix_mensuel_xof numeric(12, 0) check (prix_mensuel_xof is null or prix_mensuel_xof >= 0),
  prix_mensuel_eur numeric(10, 2) check (prix_mensuel_eur is null or prix_mensuel_eur >= 0),
  prix_commande_xof numeric(12, 0) not null default 0 check (prix_commande_xof >= 0),
  prix_commande_eur numeric(10, 2) not null default 0 check (prix_commande_eur >= 0),
  actif boolean not null default true,
  ordre integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profils(id) on delete set null,
  constraint offres_abonnement_une_devise check (prix_mensuel_xof is not null or prix_mensuel_eur is not null)
);

alter table public.offres_abonnement enable row level security;
-- Backoffice seulement (l'écran Abonnement du client la lira côté serveur).
revoke all on public.offres_abonnement from anon, authenticated;
grant all on public.offres_abonnement to service_role;

insert into public.offres_abonnement (code, nom, famille, description, prix_mensuel_xof, prix_mensuel_eur, prix_commande_xof, prix_commande_eur, ordre) values
  ('Essentiel', 'Essentiel', 'assistant', '300 échanges inclus', 15000, null, 0, 0, 10),
  ('Croissance', 'Croissance', 'assistant', '600 échanges inclus', 20000, null, 0, 0, 20),
  ('Pro', 'Pro', 'assistant', '1 200 échanges inclus', 30000, null, 0, 0, 30),
  ('Restaurant', 'Restaurant', 'restaurant', 'Module Restaurant : abonnement mensuel et part par commande prise via AkilAI', 25000, 49.99, 300, 0.83, 40)
on conflict (code) do nothing;

-- plan : clé vers les formules (valeurs actuelles inchangées).
alter table public.parametres_compte drop constraint if exists parametres_compte_plan_check;
alter table public.parametres_compte drop constraint if exists parametres_compte_plan_fkey;
alter table public.parametres_compte
  add constraint parametres_compte_plan_fkey foreign key (plan) references public.offres_abonnement (code) on update cascade;

-- Devise de facturation du compte (tous les comptes actuels : F CFA).
alter table public.parametres_compte
  add column if not exists devise_facturation text not null default 'XOF' check (devise_facturation in ('XOF', 'EUR'));

comment on column public.parametres_compte.devise_facturation is
  'Devise de facturation de l''abonnement (XOF ou EUR), réglée dans le backoffice.';

-- Le client ne modifie ni sa formule ni sa devise (aucune écriture depuis le
-- navigateur depuis la migration 019 ; garde-fou explicite en plus).
create or replace function public.parametres_compte_facturation_protegee()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated')
     and (new.plan is distinct from old.plan or new.devise_facturation is distinct from old.devise_facturation) then
    raise exception 'Modification réservée à AkilAI.';
  end if;
  return new;
end;
$$;

drop trigger if exists parametres_compte_facturation_protegee on public.parametres_compte;
create trigger parametres_compte_facturation_protegee
  before update on public.parametres_compte
  for each row execute function public.parametres_compte_facturation_protegee();

-- ----------------------------------------------------------------------------
-- Émetteur des factures et règles de TVA : champs réglables dans le
-- backoffice, à remplir après validation du comptable. NEOSEN GROUP SAS est
-- une société de droit sénégalais (siège à Dakar) : identifiants légaux libres
-- (NINEA, RCCM…), aucune valeur fiscale ici.
-- ----------------------------------------------------------------------------
create table if not exists public.emetteur_facturation (
  id boolean primary key default true check (id),
  raison_sociale text not null default '' check (char_length(raison_sociale) <= 120),
  forme_juridique text not null default '' check (char_length(forme_juridique) <= 60),
  adresse text not null default '' check (char_length(adresse) <= 300),
  pays text not null default 'SN' check (pays ~ '^[A-Z]{2}$'),
  -- [{ "libelle": "NINEA", "valeur": "…" }, …], 10 au plus.
  identifiants jsonb not null default '[]'::jsonb check (jsonb_typeof(identifiants) = 'array' and jsonb_array_length(identifiants) <= 10),
  email text not null default '' check (char_length(email) <= 120),
  telephone text not null default '' check (char_length(telephone) <= 40),
  conditions_paiement text not null default '' check (char_length(conditions_paiement) <= 500),
  mentions_pied text not null default '' check (char_length(mentions_pied) <= 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profils(id) on delete set null
);

insert into public.emetteur_facturation (id, raison_sociale, forme_juridique, adresse, pays, identifiants)
values (true, 'NEOSEN GROUP SAS', 'SAS de droit sénégalais', 'Dakar', 'SN', '[{"libelle": "NINEA", "valeur": ""}, {"libelle": "RCCM", "valeur": ""}]'::jsonb)
on conflict (id) do nothing;

alter table public.emetteur_facturation enable row level security;
revoke all on public.emetteur_facturation from anon, authenticated;
grant all on public.emetteur_facturation to service_role;

-- Règles de TVA : par pays du client (code ISO, « UE » pour les pays de
-- l'Union, « * » pour tous) et type de client. La règle la plus précise
-- l'emporte (regleTvaApplicable dans src/lib/abonnements/fiscalite-commun.ts).
create table if not exists public.regles_tva (
  id uuid primary key default gen_random_uuid(),
  pays text not null check (pays ~ '^([A-Z]{2}|UE|\*)$'),
  type_client text not null check (type_client in ('particulier', 'professionnel', '*')),
  libelle text not null check (char_length(libelle) between 1 and 60),
  taux numeric(5, 2) not null check (taux >= 0 and taux <= 100),
  autoliquidation boolean not null default false,
  -- Numéro de TVA du client exigé pour appliquer la règle (autoliquidation UE).
  exige_numero_tva boolean not null default false,
  mention text not null default '' check (char_length(mention) <= 500),
  actif boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profils(id) on delete set null,
  unique (pays, type_client)
);

alter table public.regles_tva enable row level security;
revoke all on public.regles_tva from anon, authenticated;
grant all on public.regles_tva to service_role;

-- Client facturé : type (à préciser tant que null) et numéro de TVA.
alter table public.parametres_compte
  add column if not exists type_client_facturation text check (type_client_facturation in ('particulier', 'professionnel')),
  add column if not exists numero_tva text check (numero_tva is null or char_length(numero_tva) between 4 and 20);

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
          or new.numero_tva is distinct from old.numero_tva) then
    raise exception 'Modification réservée à AkilAI.';
  end if;
  return new;
end;
$$;
