-- ============================================================================
-- Migration 083 : module Commerce, étape C1 — catalogue, variantes, stock.
--
-- - Rayons, produits (jusqu'à 3 caractéristiques : taille, couleur…),
--   variantes (une par combinaison : prix, référence, stock).
-- - Stock : « stock » = pièces en boutique, « reserve » = pièces bloquées par
--   une commande en attente ; disponible = stock - reserve. Tout changement
--   passe par une fonction de cette migration et laisse un mouvement.
-- - Réservation atomique (tout ou rien, lignes verrouillées dans le même
--   ordre) : la dernière pièce ne peut pas être vendue deux fois. Utilisée à
--   partir de C2 (commande) et C4 (live).
--
-- Le client lit ses lignes ; toutes les écritures passent par le serveur
-- (service_role). Fichiers : bucket privé « commerce », aucune policy.
-- ============================================================================

-- 1. Tables --------------------------------------------------------------------
create table if not exists public.commerce_rayons (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 60),
  description text check (description is null or char_length(description) <= 300),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists commerce_rayons_nom_idx on public.commerce_rayons (etablissement_id, lower(nom));
create index if not exists commerce_rayons_gestionnaire_idx on public.commerce_rayons (gestionnaire_id);

create table if not exists public.commerce_produits (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  -- Rayon supprimé : le produit reste, « Sans rayon ».
  rayon_id uuid references public.commerce_rayons(id) on delete set null,
  nom text not null check (char_length(nom) between 1 and 120),
  description text check (description is null or char_length(description) <= 1500),
  marque text check (marque is null or char_length(marque) <= 60),
  matiere text check (matiere is null or char_length(matiere) <= 200),
  guide_tailles text check (guide_tailles is null or char_length(guide_tailles) <= 1500),
  -- [{ "nom": "Taille", "valeurs": ["S", "M"] }]
  axes jsonb not null default '[]'::jsonb check (jsonb_typeof(axes) = 'array' and jsonb_array_length(axes) <= 3),
  -- Prix TTC dans la devise de la boutique ; une variante peut avoir le sien.
  prix numeric(12, 2) not null check (prix >= 0 and prix <= 100000000),
  prix_barre numeric(12, 2) check (prix_barre is null or (prix_barre > 0 and prix_barre <= 100000000)),
  -- { "type": "pourcentage" | "montant", "valeur": 20, "debut": "2026-12-30" | null, "fin": … } : jours
  -- inclus, dans le fuseau de la boutique.
  promotion jsonb check (promotion is null or jsonb_typeof(promotion) = 'object'),
  -- [{ "chemin": "…", "valeur": "Rouge" | null }] : photo d'une couleur, ou de tout le produit.
  photos jsonb not null default '[]'::jsonb check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 8),
  statut text not null default 'en_vente' check (statut in ('en_vente', 'masque')),
  suivi_stock boolean not null default true,
  seuil_stock_bas integer not null default 3 check (seuil_stock_bas between 0 and 10000),
  -- Texte normalisé (sans accents ni majuscules) : nom, marque, références, valeurs.
  recherche text not null default '',
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists commerce_produits_etablissement_idx on public.commerce_produits (etablissement_id, position, id);
create index if not exists commerce_produits_gestionnaire_idx on public.commerce_produits (gestionnaire_id);
create index if not exists commerce_produits_rayon_idx on public.commerce_produits (rayon_id);

create table if not exists public.commerce_variantes (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  produit_id uuid not null references public.commerce_produits(id) on delete cascade,
  -- Une valeur par caractéristique, dans l'ordre des axes du produit.
  valeurs text[] not null default '{}'::text[] check (cardinality(valeurs) <= 3),
  -- Valeurs normalisées : une seule variante par combinaison.
  cle text not null default '' check (char_length(cle) <= 200),
  sku text check (sku is null or char_length(sku) between 1 and 60),
  code_barres text check (code_barres is null or char_length(code_barres) between 1 and 60),
  prix numeric(12, 2) check (prix is null or (prix >= 0 and prix <= 100000000)),
  stock integer not null default 0 check (stock between 0 and 1000000),
  reserve integer not null default 0 check (reserve >= 0),
  actif boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint commerce_variantes_reserve_sous_stock check (reserve <= stock),
  -- Différables : deux variantes peuvent échanger leur référence dans le même enregistrement.
  constraint commerce_variantes_cle_unique unique (produit_id, cle) deferrable initially immediate,
  constraint commerce_variantes_sku_unique unique (etablissement_id, sku) deferrable initially immediate
);
create index if not exists commerce_variantes_gestionnaire_idx on public.commerce_variantes (gestionnaire_id);

create table if not exists public.commerce_mouvements_stock (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  produit_id uuid references public.commerce_produits(id) on delete set null,
  variante_id uuid references public.commerce_variantes(id) on delete set null,
  -- Nom au moment du mouvement : reste lisible si le produit est supprimé.
  libelle text not null,
  type text not null check (type in ('initial', 'entree', 'sortie', 'inventaire', 'import', 'vente', 'retour', 'suppression')),
  delta integer not null,
  stock_apres integer not null,
  motif text check (motif is null or char_length(motif) <= 200),
  -- Commande ou live à l'origine d'une vente ou d'un retour.
  reference uuid,
  auteur_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists commerce_mouvements_etablissement_idx on public.commerce_mouvements_stock (etablissement_id, created_at desc);
create index if not exists commerce_mouvements_gestionnaire_idx on public.commerce_mouvements_stock (gestionnaire_id);
create index if not exists commerce_mouvements_produit_idx on public.commerce_mouvements_stock (produit_id);
create index if not exists commerce_mouvements_variante_idx on public.commerce_mouvements_stock (variante_id);

create table if not exists public.commerce_reservations (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  variante_id uuid references public.commerce_variantes(id) on delete set null,
  quantite integer not null check (quantite between 1 and 10000),
  -- Faux : produit sans suivi de stock (rien n'est décompté).
  suivi boolean not null default true,
  origine text not null check (origine in ('commande', 'live')),
  reference uuid not null,
  statut text not null default 'active' check (statut in ('active', 'confirmee', 'liberee', 'expiree', 'retournee')),
  expire_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists commerce_reservations_reference_idx on public.commerce_reservations (gestionnaire_id, origine, reference);
create index if not exists commerce_reservations_variante_idx on public.commerce_reservations (variante_id);
create index if not exists commerce_reservations_expiration_idx on public.commerce_reservations (expire_le) where statut = 'active' and expire_le is not null;

-- 2. Droits ----------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['commerce_rayons', 'commerce_produits', 'commerce_variantes', 'commerce_mouvements_stock', 'commerce_reservations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_lecture', t);
    execute format('create policy %I on public.%I for select to authenticated using (gestionnaire_id = (select auth.uid()))', t || '_lecture', t);
  end loop;
end;
$$;

-- 3. Enregistrement de produits et de leurs variantes (fiche et import) -------------
-- Une seule transaction : tout est enregistré, ou rien.
-- p_remplacer : les variantes absentes de la liste sont supprimées (fiche) ;
-- sinon elles sont gardées (import). « stock » d'une variante existante : null
-- = inchangé. Un stock ne descend jamais sous les pièces réservées
-- (stock_limite = true dans le résultat).
create or replace function public.commerce_enregistrer_produits(
  p_gestionnaire uuid, p_etablissement uuid, p_produits jsonb, p_remplacer boolean, p_type text, p_auteur uuid
)
returns table (produit_id uuid, cree boolean, stock_limite boolean)
language plpgsql
security definer
set search_path to ''
as $$
declare
  p jsonb;
  v jsonb;
  v_id uuid;
  v_cree boolean;
  v_limite boolean;
  v_position integer;
  v_libelle text;
  v_stock integer;
  ancienne record;
  gardees uuid[];
begin
  if p_type not in ('inventaire', 'import') then
    raise exception 'type de mouvement invalide' using errcode = '22023';
  end if;
  if not exists (select 1 from public.restaurant_etablissements e where e.id = p_etablissement and e.gestionnaire_id = p_gestionnaire and e.metier = 'commerce') then
    raise exception 'BOUTIQUE_INTROUVABLE' using errcode = 'P0002';
  end if;
  set constraints public.commerce_variantes_cle_unique, public.commerce_variantes_sku_unique deferred;
  select coalesce(max(x.position), -1) into v_position from public.commerce_produits x where x.etablissement_id = p_etablissement;

  for p in select value from jsonb_array_elements(p_produits) loop
    v_id := nullif(p ->> 'id', '')::uuid;
    v_cree := v_id is null;
    v_limite := false;
    if (p ->> 'rayon_id') is not null and not exists (
      select 1 from public.commerce_rayons r where r.id = (p ->> 'rayon_id')::uuid and r.etablissement_id = p_etablissement and r.gestionnaire_id = p_gestionnaire
    ) then
      raise exception 'RAYON_INTROUVABLE' using errcode = 'P0002';
    end if;
    if v_cree then
      v_position := v_position + 1;
      insert into public.commerce_produits (gestionnaire_id, etablissement_id, rayon_id, nom, description, marque, matiere, guide_tailles, axes, prix, prix_barre, promotion, statut, suivi_stock, seuil_stock_bas, recherche, position)
      values (p_gestionnaire, p_etablissement, (p ->> 'rayon_id')::uuid, p ->> 'nom', p ->> 'description', p ->> 'marque', p ->> 'matiere', p ->> 'guide_tailles', p -> 'axes',
              (p ->> 'prix')::numeric, (p ->> 'prix_barre')::numeric, nullif(p -> 'promotion', 'null'::jsonb), p ->> 'statut', (p ->> 'suivi_stock')::boolean, (p ->> 'seuil_stock_bas')::integer, p ->> 'recherche', v_position)
      returning id into v_id;
    else
      update public.commerce_produits x
         set rayon_id = (p ->> 'rayon_id')::uuid, nom = p ->> 'nom', description = p ->> 'description', marque = p ->> 'marque', matiere = p ->> 'matiere',
             guide_tailles = p ->> 'guide_tailles', axes = p -> 'axes', prix = (p ->> 'prix')::numeric, prix_barre = (p ->> 'prix_barre')::numeric,
             promotion = nullif(p -> 'promotion', 'null'::jsonb), statut = p ->> 'statut', suivi_stock = (p ->> 'suivi_stock')::boolean,
             seuil_stock_bas = (p ->> 'seuil_stock_bas')::integer, recherche = p ->> 'recherche', updated_at = now()
       where x.id = v_id and x.etablissement_id = p_etablissement and x.gestionnaire_id = p_gestionnaire;
      if not found then
        raise exception 'PRODUIT_INTROUVABLE' using errcode = 'P0002';
      end if;
    end if;

    gardees := '{}';
    for v in select value from jsonb_array_elements(p -> 'variantes') loop
      v_libelle := (p ->> 'nom') || coalesce(' – ' || nullif(array_to_string(array(select jsonb_array_elements_text(v -> 'valeurs')), ' / '), ''), '');
      select x.id, x.stock, x.reserve into ancienne
        from public.commerce_variantes x
       where x.produit_id = v_id and case when nullif(v ->> 'id', '') is not null then x.id = (v ->> 'id')::uuid else x.cle = v ->> 'cle' end
         and not (x.id = any (gardees))
       limit 1
         for update;
      if found then
        -- greatest() ignore les null : le cas « inchangé » est traité à part.
        v_stock := case when (v ->> 'stock') is null then ancienne.stock else greatest((v ->> 'stock')::integer, ancienne.reserve) end;
        if (v ->> 'stock')::integer < ancienne.reserve then
          v_limite := true;
        end if;
        update public.commerce_variantes x
           set valeurs = array(select jsonb_array_elements_text(v -> 'valeurs')), cle = v ->> 'cle', sku = v ->> 'sku', code_barres = v ->> 'code_barres',
               prix = (v ->> 'prix')::numeric, actif = (v ->> 'actif')::boolean, position = (v ->> 'position')::integer, stock = v_stock, updated_at = now()
         where x.id = ancienne.id;
        gardees := gardees || ancienne.id;
        if v_stock <> ancienne.stock then
          insert into public.commerce_mouvements_stock (gestionnaire_id, etablissement_id, produit_id, variante_id, libelle, type, delta, stock_apres, auteur_id)
          values (p_gestionnaire, p_etablissement, v_id, ancienne.id, v_libelle, p_type, v_stock - ancienne.stock, v_stock, p_auteur);
        end if;
      else
        if nullif(v ->> 'id', '') is not null then
          raise exception 'VARIANTE_INTROUVABLE' using errcode = 'P0002';
        end if;
        v_stock := coalesce((v ->> 'stock')::integer, 0);
        insert into public.commerce_variantes (gestionnaire_id, etablissement_id, produit_id, valeurs, cle, sku, code_barres, prix, stock, actif, position)
        values (p_gestionnaire, p_etablissement, v_id, array(select jsonb_array_elements_text(v -> 'valeurs')), v ->> 'cle', v ->> 'sku', v ->> 'code_barres',
                (v ->> 'prix')::numeric, v_stock, (v ->> 'actif')::boolean, (v ->> 'position')::integer)
        returning id into ancienne.id;
        gardees := gardees || ancienne.id;
        if v_stock > 0 then
          insert into public.commerce_mouvements_stock (gestionnaire_id, etablissement_id, produit_id, variante_id, libelle, type, delta, stock_apres, auteur_id)
          values (p_gestionnaire, p_etablissement, v_id, ancienne.id, v_libelle, 'initial', v_stock, v_stock, p_auteur);
        end if;
      end if;
    end loop;

    if p_remplacer then
      perform 1 from public.commerce_variantes x where x.produit_id = v_id and not (x.id = any (gardees)) order by x.id for update;
      if exists (select 1 from public.commerce_variantes x where x.produit_id = v_id and not (x.id = any (gardees)) and x.reserve > 0) then
        raise exception 'VARIANTE_RESERVEE' using errcode = 'P0003';
      end if;
      insert into public.commerce_mouvements_stock (gestionnaire_id, etablissement_id, produit_id, libelle, type, delta, stock_apres, auteur_id)
      select p_gestionnaire, p_etablissement, v_id, (p ->> 'nom') || coalesce(' – ' || nullif(array_to_string(x.valeurs, ' / '), ''), ''), 'suppression', -x.stock, 0, p_auteur
        from public.commerce_variantes x
       where x.produit_id = v_id and not (x.id = any (gardees)) and x.stock > 0;
      delete from public.commerce_variantes x where x.produit_id = v_id and not (x.id = any (gardees));
    end if;

    produit_id := v_id;
    cree := v_cree;
    stock_limite := v_limite;
    return next;
  end loop;
  set constraints public.commerce_variantes_cle_unique, public.commerce_variantes_sku_unique immediate;
end;
$$;

create or replace function public.commerce_supprimer_produit(p_gestionnaire uuid, p_produit uuid, p_auteur uuid)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform 1 from public.commerce_variantes x where x.produit_id = p_produit and x.gestionnaire_id = p_gestionnaire order by x.id for update;
  if exists (select 1 from public.commerce_variantes x where x.produit_id = p_produit and x.gestionnaire_id = p_gestionnaire and x.reserve > 0) then
    raise exception 'VARIANTE_RESERVEE' using errcode = 'P0003';
  end if;
  insert into public.commerce_mouvements_stock (gestionnaire_id, etablissement_id, libelle, type, delta, stock_apres, auteur_id)
  select x.gestionnaire_id, x.etablissement_id, p.nom || coalesce(' – ' || nullif(array_to_string(x.valeurs, ' / '), ''), ''), 'suppression', -x.stock, 0, p_auteur
    from public.commerce_variantes x join public.commerce_produits p on p.id = x.produit_id
   where x.produit_id = p_produit and x.gestionnaire_id = p_gestionnaire and x.stock > 0;
  delete from public.commerce_produits p where p.id = p_produit and p.gestionnaire_id = p_gestionnaire;
  return found;
end;
$$;

-- 4. Stock ------------------------------------------------------------------------
create or replace function public.commerce_ajuster_stock(p_gestionnaire uuid, p_variante uuid, p_type text, p_quantite integer, p_motif text, p_auteur uuid)
returns table (stock integer, reserve integer)
language plpgsql
security definer
set search_path to ''
as $$
declare
  x record;
  v_nouveau integer;
begin
  select v.id, v.stock, v.reserve, v.produit_id, v.etablissement_id, p.nom || coalesce(' – ' || nullif(array_to_string(v.valeurs, ' / '), ''), '') as libelle
    into x
    from public.commerce_variantes v join public.commerce_produits p on p.id = v.produit_id
   where v.id = p_variante and v.gestionnaire_id = p_gestionnaire
     for update of v;
  if not found then
    raise exception 'VARIANTE_INTROUVABLE' using errcode = 'P0002';
  end if;
  v_nouveau := case p_type when 'entree' then x.stock + p_quantite when 'sortie' then x.stock - p_quantite when 'inventaire' then p_quantite end;
  if v_nouveau is null or p_quantite < 0 or v_nouveau > 1000000 then
    raise exception 'quantité invalide' using errcode = '22023';
  end if;
  if v_nouveau < x.reserve then
    raise exception 'STOCK_INSUFFISANT' using errcode = 'P0003';
  end if;
  if v_nouveau <> x.stock then
    update public.commerce_variantes v set stock = v_nouveau, updated_at = now() where v.id = x.id;
    insert into public.commerce_mouvements_stock (gestionnaire_id, etablissement_id, produit_id, variante_id, libelle, type, delta, stock_apres, motif, auteur_id)
    values (p_gestionnaire, x.etablissement_id, x.produit_id, x.id, x.libelle, p_type, v_nouveau - x.stock, v_nouveau, p_motif, p_auteur);
  end if;
  return query select v_nouveau, x.reserve;
end;
$$;

-- Réservation tout ou rien. p_articles : [{ "variante_id": …, "quantite": 2 }].
-- Même référence déjà réservée : rien n'est réservé deux fois.
create or replace function public.commerce_reserver(p_gestionnaire uuid, p_origine text, p_reference uuid, p_articles jsonb, p_expire_le timestamptz)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  a record;
  v record;
  manquants jsonb := '[]'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('commerce_reservation:' || p_reference::text, 0));
  if exists (select 1 from public.commerce_reservations r where r.gestionnaire_id = p_gestionnaire and r.origine = p_origine and r.reference = p_reference and r.statut in ('active', 'confirmee')) then
    return jsonb_build_object('ok', true, 'deja', true, 'manquants', manquants);
  end if;
  if jsonb_array_length(p_articles) = 0 or exists (select 1 from jsonb_array_elements(p_articles) e where coalesce((e ->> 'quantite')::integer, 0) < 1) then
    raise exception 'articles invalides' using errcode = '22023';
  end if;
  -- Verrous toujours pris dans le même ordre : pas d'interblocage.
  for a in
    select (e ->> 'variante_id')::uuid as id, sum((e ->> 'quantite')::integer)::integer as quantite
      from jsonb_array_elements(p_articles) e group by 1 order by 1
  loop
    select x.stock, x.reserve, x.actif, p.statut, p.suivi_stock into v
      from public.commerce_variantes x join public.commerce_produits p on p.id = x.produit_id
     where x.id = a.id and x.gestionnaire_id = p_gestionnaire
       for update of x;
    if not found or not v.actif or v.statut <> 'en_vente' then
      manquants := manquants || jsonb_build_object('variante_id', a.id, 'disponible', 0);
    elsif v.suivi_stock and v.stock - v.reserve < a.quantite then
      manquants := manquants || jsonb_build_object('variante_id', a.id, 'disponible', v.stock - v.reserve);
    end if;
  end loop;
  if jsonb_array_length(manquants) > 0 then
    return jsonb_build_object('ok', false, 'manquants', manquants);
  end if;
  for a in
    select (e ->> 'variante_id')::uuid as id, sum((e ->> 'quantite')::integer)::integer as quantite, bool_and(p.suivi_stock) as suivi
      from jsonb_array_elements(p_articles) e
      join public.commerce_variantes x on x.id = (e ->> 'variante_id')::uuid
      join public.commerce_produits p on p.id = x.produit_id
     group by 1 order by 1
  loop
    if a.suivi then
      update public.commerce_variantes x set reserve = x.reserve + a.quantite, updated_at = now() where x.id = a.id;
    end if;
    insert into public.commerce_reservations (gestionnaire_id, variante_id, quantite, suivi, origine, reference, expire_le)
    values (p_gestionnaire, a.id, a.quantite, a.suivi, p_origine, p_reference, p_expire_le);
  end loop;
  return jsonb_build_object('ok', true, 'manquants', manquants);
end;
$$;

-- Fin d'une réservation : « liberee » (annulée), « expiree », « confirmee »
-- (vendue : le stock baisse) ; « retournee » remet en stock une vente
-- confirmée. Renvoie le nombre de lignes changées (0 = déjà fait).
create or replace function public.commerce_cloturer_reservation(p_gestionnaire uuid, p_origine text, p_reference uuid, p_statut text)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
  v record;
  n integer := 0;
begin
  if p_statut not in ('liberee', 'expiree', 'confirmee', 'retournee') then
    raise exception 'statut invalide' using errcode = '22023';
  end if;
  for r in
    select x.id, x.variante_id, x.quantite, x.suivi from public.commerce_reservations x
     where x.gestionnaire_id = p_gestionnaire and x.origine = p_origine and x.reference = p_reference
       and x.statut = case when p_statut = 'retournee' then 'confirmee' else 'active' end
     order by x.variante_id for update
  loop
    update public.commerce_reservations x set statut = p_statut, updated_at = now() where x.id = r.id;
    n := n + 1;
    if r.suivi and r.variante_id is not null then
      update public.commerce_variantes x
         set reserve = x.reserve - case when p_statut = 'retournee' then 0 else r.quantite end,
             stock = x.stock + case p_statut when 'confirmee' then -r.quantite when 'retournee' then r.quantite else 0 end,
             updated_at = now()
       where x.id = r.variante_id
      returning x.id, x.stock, x.valeurs, x.produit_id, x.etablissement_id into v;
      if found and p_statut in ('confirmee', 'retournee') then
        insert into public.commerce_mouvements_stock (gestionnaire_id, etablissement_id, produit_id, variante_id, libelle, type, delta, stock_apres, reference)
        select p_gestionnaire, v.etablissement_id, v.produit_id, v.id, p.nom || coalesce(' – ' || nullif(array_to_string(v.valeurs, ' / '), ''), ''),
               case p_statut when 'confirmee' then 'vente' else 'retour' end, case p_statut when 'confirmee' then -r.quantite else r.quantite end, v.stock, p_reference
          from public.commerce_produits p where p.id = v.produit_id;
      end if;
    end if;
  end loop;
  return n;
end;
$$;

-- Réservations arrivées à échéance (appelée par une tâche à partir de C2).
create or replace function public.commerce_expirer_reservations(p_limite integer default 200)
returns table (gestionnaire_id uuid, origine text, reference uuid)
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
begin
  for r in
    select distinct x.gestionnaire_id as g, x.origine as o, x.reference as ref from public.commerce_reservations x
     where x.statut = 'active' and x.expire_le is not null and x.expire_le <= now()
     order by 3 limit p_limite
  loop
    if public.commerce_cloturer_reservation(r.g, r.o, r.ref, 'expiree') > 0 then
      gestionnaire_id := r.g; origine := r.o; reference := r.ref;
      return next;
    end if;
  end loop;
end;
$$;

-- 5. Liste du catalogue : recherche, rayon, état du stock, page -----------------------
-- p_filtre : tous | en_vente | masque | rupture | stock_bas. p_rayon null = tous ;
-- p_sans_rayon = produits sans rayon. p_mots : mots déjà normalisés, tous exigés.
create or replace function public.commerce_lister_produits(
  p_gestionnaire uuid, p_etablissement uuid, p_mots text[], p_rayon uuid, p_sans_rayon boolean, p_filtre text, p_limite integer, p_decalage integer
)
returns table (produit_id uuid, total bigint)
language sql
stable
security definer
set search_path to ''
as $$
  with s as (
    select p.id, p.position, r.position as rang,
           p.suivi_stock and not exists (select 1 from public.commerce_variantes v where v.produit_id = p.id and v.actif and v.stock > v.reserve) as rupture,
           p.suivi_stock and exists (select 1 from public.commerce_variantes v where v.produit_id = p.id and v.actif and v.stock - v.reserve <= p.seuil_stock_bas) as bas
      from public.commerce_produits p left join public.commerce_rayons r on r.id = p.rayon_id
     where p.gestionnaire_id = p_gestionnaire and p.etablissement_id = p_etablissement
       and (p_rayon is null or p.rayon_id = p_rayon)
       and (not p_sans_rayon or p.rayon_id is null)
       and (p_filtre not in ('en_vente', 'masque') or p.statut = p_filtre)
       and (p_filtre not in ('rupture', 'stock_bas') or p.statut = 'en_vente')
       and not exists (select 1 from unnest(p_mots) m where position(m in p.recherche) = 0)
  )
  select s.id, count(*) over () from s
   where p_filtre not in ('rupture', 'stock_bas') or (p_filtre = 'rupture' and s.rupture) or (p_filtre = 'stock_bas' and s.bas)
   order by s.rang nulls last, s.position, s.id
   limit p_limite offset p_decalage;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'commerce_enregistrer_produits(uuid, uuid, jsonb, boolean, text, uuid)', 'commerce_supprimer_produit(uuid, uuid, uuid)',
    'commerce_ajuster_stock(uuid, uuid, text, integer, text, uuid)', 'commerce_reserver(uuid, text, uuid, jsonb, timestamptz)',
    'commerce_cloturer_reservation(uuid, text, uuid, text)', 'commerce_expirer_reservations(integer)',
    'commerce_lister_produits(uuid, uuid, text[], uuid, boolean, text, integer, integer)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

-- 6. Photos des produits : bucket privé, lecture par URL signée ------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('commerce', 'commerce', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
