-- ============================================================================
-- Migration 044 — Module Restaurant, étape R1-a : le menu.
--
-- AkilAI Restaurants prend et transmet les commandes (WhatsApp d'abord) : ce
-- n'est pas une caisse (ni stocks, ni recettes, ni encaissement). Cette
-- migration ne crée que le menu ; la commande viendra en R1-b.
--
-- 1. Module à la carte « restaurant » (parametres_compte.modules_actifs).
-- 2. restaurant_etablissements : un ou plusieurs par compte (adresse reprise
--    des adresses du Profil de l'entreprise), devise XOF ou EUR, horaires de
--    commande par jour et par service (ou ceux d'ouverture).
-- 3. restaurant_categories, restaurant_produits (par établissement),
--    restaurant_groupes_options (réutilisables dans tout le compte),
--    restaurant_formules (étapes et suppléments).
-- 4. restaurant_imports : brouillons d'import d'un menu (photo ou PDF lus par
--    l'IA), rien n'est créé avant la validation par le client.
-- 5. Bucket privé « restaurant » (photos des plats, fichiers importés).
-- 6. Tarif de crédits ia_import_menu (par page ou photo lue).
--
-- Droits (règle 1 de CLAUDE.md) : le client lit ses lignes (SELECT +
-- policy) ; toutes les écritures passent par le serveur (service_role).
-- ============================================================================

-- 1. Module -------------------------------------------------------------------
alter table public.parametres_compte drop constraint if exists parametres_compte_modules_actifs_check;
alter table public.parametres_compte
  add constraint parametres_compte_modules_actifs_check check (modules_actifs <@ array['publication', 'restaurant']::text[]);

-- 2. Établissements -----------------------------------------------------------
create table if not exists public.restaurant_etablissements (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 80),
  -- Adresse du Profil de l'entreprise (facultative).
  adresse_id uuid references public.adresses_entreprise(id) on delete set null,
  devise text not null default 'XOF' check (devise in ('XOF', 'EUR')),
  -- 'ouverture' : on prend les commandes pendant les horaires d'ouverture
  -- (Assistant IA → Horaires) ; 'specifiques' : horaires_commande ci-dessous.
  horaires_mode text not null default 'ouverture' check (horaires_mode in ('ouverture', 'specifiques')),
  -- { "1": { "midi": { "debut": "11:30", "fin": "14:30" }, "soir": null }, … } (1 = lundi)
  horaires_commande jsonb not null default '{}'::jsonb check (jsonb_typeof(horaires_commande) = 'object'),
  -- Heure à partir de laquelle on est au service du soir (mode 'ouverture').
  debut_service_soir text not null default '16:00' check (debut_service_soir ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists restaurant_etablissements_gestionnaire_idx on public.restaurant_etablissements (gestionnaire_id, position);

-- 3. Menu ---------------------------------------------------------------------
create table if not exists public.restaurant_categories (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 60),
  description text check (description is null or char_length(description) <= 300),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists restaurant_categories_etablissement_idx on public.restaurant_categories (etablissement_id, position);
create index if not exists restaurant_categories_gestionnaire_idx on public.restaurant_categories (gestionnaire_id);

create table if not exists public.restaurant_groupes_options (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 60),
  choix text not null default 'unique' check (choix in ('unique', 'multiple')),
  obligatoire boolean not null default false,
  minimum integer not null default 0 check (minimum between 0 and 20),
  maximum integer not null default 1 check (maximum between 1 and 20),
  -- [{ "id": "…", "nom": "Saignant", "prix": 0, "rupture": false }]
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) <= 30),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (minimum <= maximum)
);
create index if not exists restaurant_groupes_options_gestionnaire_idx on public.restaurant_groupes_options (gestionnaire_id, position);

create table if not exists public.restaurant_produits (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  categorie_id uuid not null references public.restaurant_categories(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 80),
  description text check (description is null or char_length(description) <= 500),
  -- Photo carrée dans le bucket « restaurant » ({gestionnaire}/produits/…).
  photo_chemin text check (photo_chemin is null or char_length(photo_chemin) <= 300),
  -- Prix TTC dans la devise de l'établissement.
  prix numeric(12, 2) not null check (prix >= 0 and prix <= 100000000),
  taux_tva numeric(4, 2) check (taux_tva is null or taux_tva in (0, 2.1, 5.5, 10, 20)),
  position integer not null default 0,
  mentions text[] not null default '{}'::text[]
    check (mentions <@ array['vegetarien', 'vegan', 'halal', 'epice', 'nouveau']::text[]),
  -- Les 14 allergènes à déclaration obligatoire (règlement UE 1169/2011).
  allergenes text[] not null default '{}'::text[]
    check (allergenes <@ array['gluten', 'crustaces', 'oeufs', 'poissons', 'arachides', 'soja', 'lait', 'fruits_a_coque', 'celeri', 'moutarde', 'sesame', 'sulfites', 'lupin', 'mollusques']::text[]),
  service text not null default 'journee' check (service in ('journee', 'midi', 'soir')),
  -- Jours où le plat est proposé (1 = lundi … 7 = dimanche).
  jours smallint[] not null default '{1,2,3,4,5,6,7}'::smallint[]
    check (jours <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality(jours) >= 1),
  statut text not null default 'en_vente' check (statut in ('en_vente', 'rupture', 'masque')),
  -- Groupes d'options proposés, dans l'ordre (restaurant_groupes_options).
  groupes_options uuid[] not null default '{}'::uuid[] check (cardinality(groupes_options) <= 10),
  -- Produits à proposer en plus (vente additionnelle, utilisée en R1-b).
  suggestions uuid[] not null default '{}'::uuid[] check (cardinality(suggestions) <= 6),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists restaurant_produits_categorie_idx on public.restaurant_produits (categorie_id, position);
create index if not exists restaurant_produits_etablissement_idx on public.restaurant_produits (etablissement_id);
create index if not exists restaurant_produits_gestionnaire_idx on public.restaurant_produits (gestionnaire_id);

create table if not exists public.restaurant_formules (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 80),
  description text check (description is null or char_length(description) <= 500),
  photo_chemin text check (photo_chemin is null or char_length(photo_chemin) <= 300),
  prix numeric(12, 2) not null check (prix >= 0 and prix <= 100000000),
  taux_tva numeric(4, 2) check (taux_tva is null or taux_tva in (0, 2.1, 5.5, 10, 20)),
  -- [{ "id": "…", "nom": "Plat", "quantite": 1, "produits": [{ "produit_id": "…", "supplement": 0 }] }]
  etapes jsonb not null default '[]'::jsonb check (jsonb_typeof(etapes) = 'array' and jsonb_array_length(etapes) <= 8),
  service text not null default 'journee' check (service in ('journee', 'midi', 'soir')),
  jours smallint[] not null default '{1,2,3,4,5,6,7}'::smallint[]
    check (jours <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality(jours) >= 1),
  statut text not null default 'en_vente' check (statut in ('en_vente', 'rupture', 'masque')),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists restaurant_formules_etablissement_idx on public.restaurant_formules (etablissement_id, position);
create index if not exists restaurant_formules_gestionnaire_idx on public.restaurant_formules (gestionnaire_id);

-- 4. Imports (brouillons lus par l'IA) ---------------------------------------
create table if not exists public.restaurant_imports (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  statut text not null default 'en_attente' check (statut in ('en_attente', 'en_cours', 'pret', 'erreur', 'valide', 'abandonne')),
  -- Fichiers envoyés (bucket « restaurant », {gestionnaire}/imports/{id}/…).
  fichiers jsonb not null default '[]'::jsonb check (jsonb_typeof(fichiers) = 'array' and jsonb_array_length(fichiers) <= 10),
  nb_pages integer check (nb_pages is null or nb_pages between 0 and 50),
  -- Brouillon structuré proposé par l'IA, corrigé par le client avant validation.
  brouillon jsonb,
  erreur text check (erreur is null or char_length(erreur) <= 300),
  valide_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists restaurant_imports_gestionnaire_idx on public.restaurant_imports (gestionnaire_id, created_at desc);

-- Droits ----------------------------------------------------------------------
alter table public.restaurant_etablissements enable row level security;
alter table public.restaurant_categories enable row level security;
alter table public.restaurant_groupes_options enable row level security;
alter table public.restaurant_produits enable row level security;
alter table public.restaurant_formules enable row level security;
alter table public.restaurant_imports enable row level security;

revoke all on public.restaurant_etablissements, public.restaurant_categories, public.restaurant_groupes_options,
  public.restaurant_produits, public.restaurant_formules, public.restaurant_imports from anon, authenticated;
grant select on public.restaurant_etablissements, public.restaurant_categories, public.restaurant_groupes_options,
  public.restaurant_produits, public.restaurant_formules, public.restaurant_imports to authenticated;
grant all on public.restaurant_etablissements, public.restaurant_categories, public.restaurant_groupes_options,
  public.restaurant_produits, public.restaurant_formules, public.restaurant_imports to service_role;

drop policy if exists "restaurant_etablissements_lecture" on public.restaurant_etablissements;
create policy "restaurant_etablissements_lecture" on public.restaurant_etablissements
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "restaurant_categories_lecture" on public.restaurant_categories;
create policy "restaurant_categories_lecture" on public.restaurant_categories
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "restaurant_groupes_options_lecture" on public.restaurant_groupes_options;
create policy "restaurant_groupes_options_lecture" on public.restaurant_groupes_options
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "restaurant_produits_lecture" on public.restaurant_produits;
create policy "restaurant_produits_lecture" on public.restaurant_produits
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "restaurant_formules_lecture" on public.restaurant_formules;
create policy "restaurant_formules_lecture" on public.restaurant_formules
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "restaurant_imports_lecture" on public.restaurant_imports;
create policy "restaurant_imports_lecture" on public.restaurant_imports
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

-- 5. Bucket privé : photos des plats et fichiers importés. Aucune policy
-- client : envoi par URL signée délivrée par le serveur, lecture par URL
-- signée temporaire.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('restaurant', 'restaurant', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 6. Crédits (module « ia ») : lecture d'un menu par l'IA, par page ou photo.
insert into public.tarifs_credits (action, categorie, pays, credits, cout_fournisseur_estime, devise, libelle, actif)
select 'ia_import_menu', null, '*', 2, 0.015, 'USD', 'Lecture d''un menu par l''IA (par photo ou page de PDF)', true
where not exists (select 1 from public.tarifs_credits where action = 'ia_import_menu');
