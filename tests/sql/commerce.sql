-- Essai des migrations 082 à 084 sur une base vide (tests/sql/essai.sh).
\set ON_ERROR_STOP 1
create role anon; create role authenticated; create role service_role;
create schema auth; create function auth.uid() returns uuid language sql as 'select null::uuid';
create schema storage; create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table profils(id uuid primary key);
create table restaurant_etablissements(id uuid primary key default gen_random_uuid(), gestionnaire_id uuid, nom text, channel_account_id uuid);
create table restaurant_commandes(id uuid primary key default gen_random_uuid(), gestionnaire_id uuid, etablissement_id uuid references restaurant_etablissements on delete set null, statut text, acceptee_le timestamptz, payee_le timestamptz, rembourse_le timestamptz, paiement_statut text, demonstration boolean not null default false);
create table parametres_compte(gestionnaire_id uuid, modules_actifs text[]);
create table offres_abonnement(code text primary key, nom text, famille text, description text, prix_mensuel_xof numeric, prix_mensuel_eur numeric, prix_commande_xof numeric, prix_commande_eur numeric, actif boolean default true, ordre int);
create table factures_abonnement(id uuid primary key default gen_random_uuid(), gestionnaire_id uuid);
create table commandes_facturees(commande_id uuid primary key references restaurant_commandes on delete cascade, facture_id uuid);
\i supabase/migration_082_socle_commerce.sql
\i supabase/migration_083_commerce_catalogue.sql
\i supabase/migration_083_commerce_catalogue.sql
\i supabase/migration_084_formules_par_metier.sql
\i supabase/migration_084_formules_par_metier.sql

insert into profils values ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
insert into restaurant_etablissements(id, gestionnaire_id, nom, metier) values
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000001', 'Boutique', 'commerce'),
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', 'Resto', 'restaurant');

create function essai_produit(nom text, variantes jsonb, id uuid default null, suivi boolean default true) returns jsonb language sql as $$
  select jsonb_build_object('id', id, 'nom', nom, 'axes', '[{"nom":"Taille","valeurs":["S","M"]}]'::jsonb, 'prix', 5000, 'statut', 'en_vente', 'suivi_stock', suivi, 'seuil_stock_bas', 1, 'recherche', lower(nom), 'promotion', null, 'variantes', variantes)
$$;
create function essai_variante(taille text, sku text, stock int, id uuid default null) returns jsonb language sql as $$
  select jsonb_build_object('id', id, 'valeurs', jsonb_build_array(taille), 'cle', lower(taille), 'sku', sku, 'actif', true, 'position', 0, 'stock', stock)
$$;

do $$
declare
  g uuid := '00000000-0000-4000-8000-000000000001'; autre uuid := '00000000-0000-4000-8000-000000000002';
  b uuid := '00000000-0000-4000-8000-0000000000b1'; a uuid := '00000000-0000-4000-8000-0000000000a1';
  p uuid; vs uuid; vm uuid; r1 uuid := gen_random_uuid(); r2 uuid := gen_random_uuid(); r3 uuid := gen_random_uuid(); j jsonb; n int; l boolean; f uuid;
begin
  -- Création
  select produit_id into p from commerce_enregistrer_produits(g, b, jsonb_build_array(essai_produit('Robe', jsonb_build_array(essai_variante('S', 'R-S', 1), essai_variante('M', 'R-M', 5)))), true, 'inventaire', g);
  select id into vs from commerce_variantes where cle = 's'; select id into vm from commerce_variantes where cle = 'm';
  assert (select count(*) from commerce_mouvements_stock where type = 'initial') = 2;
  assert (select promotion is null from commerce_produits where id = p);
  -- Échange de références dans le même enregistrement
  perform commerce_enregistrer_produits(g, b, jsonb_build_array(essai_produit('Robe', jsonb_build_array(essai_variante('S', 'R-M', null, vs), essai_variante('M', 'R-S', null, vm)), p)), true, 'inventaire', g);
  assert (select sku from commerce_variantes where id = vs) = 'R-M' and (select stock from commerce_variantes where id = vm) = 5;
  -- Référence en double refusée, rien d'enregistré
  begin
    perform commerce_enregistrer_produits(g, b, jsonb_build_array(essai_produit('Sac', jsonb_build_array(essai_variante('S', 'R-S', 1)))), true, 'inventaire', g);
    raise exception 'ECHEC doublon';
  exception when unique_violation then null; end;
  assert (select count(*) from commerce_produits) = 1;
  -- Un restaurant, ou la boutique d'un autre compte, n'a pas de catalogue
  begin perform commerce_enregistrer_produits(g, a, '[]', true, 'inventaire', g); raise exception 'ECHEC resto'; exception when no_data_found then null; end;
  begin perform commerce_enregistrer_produits(autre, b, '[]', true, 'inventaire', g); raise exception 'ECHEC autre'; exception when no_data_found then null; end;
  -- Réservation : tout ou rien
  j := commerce_reserver(g, 'commande', r1, jsonb_build_array(jsonb_build_object('variante_id', vs, 'quantite', 1), jsonb_build_object('variante_id', vm, 'quantite', 9)), null);
  assert not (j ->> 'ok')::boolean and j -> 'manquants' -> 0 ->> 'disponible' = '5', j::text;
  assert (select sum(reserve) from commerce_variantes) = 0;
  j := commerce_reserver(g, 'commande', r1, jsonb_build_array(jsonb_build_object('variante_id', vs, 'quantite', 1), jsonb_build_object('variante_id', vm, 'quantite', 1), jsonb_build_object('variante_id', vm, 'quantite', 1)), null);
  assert (j ->> 'ok')::boolean and (select reserve from commerce_variantes where id = vm) = 2;
  j := commerce_reserver(g, 'commande', r1, jsonb_build_array(jsonb_build_object('variante_id', vm, 'quantite', 1)), null);
  assert (j ->> 'deja')::boolean and (select reserve from commerce_variantes where id = vm) = 2, 'même référence';
  assert not (commerce_reserver(g, 'commande', r2, jsonb_build_array(jsonb_build_object('variante_id', vs, 'quantite', 1)), null) ->> 'ok')::boolean, 'dernière pièce déjà réservée';
  assert not (commerce_reserver(autre, 'commande', r2, jsonb_build_array(jsonb_build_object('variante_id', vm, 'quantite', 1)), null) ->> 'ok')::boolean, 'autre compte';
  -- Stock réservé protégé
  begin perform commerce_ajuster_stock(g, vm, 'inventaire', 1, null, g); raise exception 'ECHEC ajuster'; exception when sqlstate 'P0003' then null; end;
  begin perform commerce_supprimer_produit(g, p, g); raise exception 'ECHEC supprimer'; exception when sqlstate 'P0003' then null; end;
  begin perform commerce_enregistrer_produits(g, b, jsonb_build_array(essai_produit('Robe', jsonb_build_array(essai_variante('S', 'R-S', null, vs)), p)), true, 'inventaire', g); raise exception 'ECHEC retrait'; exception when sqlstate 'P0003' then null; end;
  select stock_limite into l from commerce_enregistrer_produits(g, b, jsonb_build_array(essai_produit('Robe', jsonb_build_array(essai_variante('M', 'R-S', 0)), p)), false, 'import', g);
  assert l and (select stock from commerce_variantes where id = vm) = 2, 'import ramené aux pièces réservées';
  -- Vente, retour, libération, expiration
  assert commerce_cloturer_reservation(g, 'commande', r1, 'confirmee') = 2 and commerce_cloturer_reservation(g, 'commande', r1, 'confirmee') = 0;
  assert (select stock = 0 and reserve = 0 from commerce_variantes where id = vm) and (select count(*) from commerce_mouvements_stock where type = 'vente') = 2;
  assert commerce_cloturer_reservation(g, 'commande', r1, 'retournee') = 2;
  assert (select stock from commerce_variantes where id = vm) = 2;
  perform commerce_reserver(g, 'live', r3, jsonb_build_array(jsonb_build_object('variante_id', vm, 'quantite', 1)), now() - interval '1 second');
  select count(*) into n from commerce_expirer_reservations(); assert n = 1 and (select reserve from commerce_variantes where id = vm) = 0;
  select count(*) into n from commerce_expirer_reservations(); assert n = 0;
  perform commerce_ajuster_stock(g, vm, 'entree', 3, 'Livraison', g); perform commerce_ajuster_stock(g, vm, 'sortie', 1, null, g);
  assert (select stock from commerce_variantes where id = vm) = 4;
  -- Chaque mouvement explique le stock
  assert (select sum(delta) from commerce_mouvements_stock where variante_id = vm) = 4;
  -- Sans suivi de stock : toujours vendable, rien décompté
  perform commerce_enregistrer_produits(g, b, jsonb_build_array(essai_produit('Gravure', jsonb_build_array(essai_variante('S', null, null)), null, false)), true, 'inventaire', g);
  assert (commerce_reserver(g, 'commande', r2, (select jsonb_build_array(jsonb_build_object('variante_id', v.id, 'quantite', 3)) from commerce_variantes v join commerce_produits q on q.id = v.produit_id where q.nom = 'Gravure'), null) ->> 'ok')::boolean;
  assert commerce_cloturer_reservation(g, 'commande', r2, 'confirmee') = 1;
  -- Liste
  assert (select total from commerce_lister_produits(g, b, array['rob'], null, false, 'tous', 10, 0)) = 1;
  perform commerce_ajuster_stock(g, vs, 'inventaire', 0, null, g);
  assert (select count(*) from commerce_lister_produits(g, b, '{}', null, false, 'stock_bas', 10, 0)) = 1 and (select count(*) from commerce_lister_produits(g, b, '{}', null, false, 'rupture', 10, 0)) = 0;
  assert (select count(*) from commerce_lister_produits(autre, b, '{}', null, false, 'tous', 10, 0)) = 0;
  -- Suppression
  assert commerce_supprimer_produit(g, p, g);
  assert (select count(*) from commerce_mouvements_stock where type = 'suppression' and produit_id is null) = 1;
  -- Facture : chaque métier à part
  insert into restaurant_commandes(gestionnaire_id, etablissement_id, statut, acceptee_le) values (g, a, 'terminee', '2026-12-10'), (g, b, 'terminee', '2026-12-10'), (g, b, 'terminee', '2026-12-11');
  insert into factures_abonnement(gestionnaire_id) values (g) returning id into f;
  assert (select nombre from figer_commandes_facturees(f, '2026-12-01', '2027-01-01', 'restaurant')) = 1;
  assert (select nombre from figer_commandes_facturees(f, '2026-12-01', '2027-01-01', 'commerce') where metier = 'commerce') = 2;
  assert not has_function_privilege('authenticated', 'commerce_reserver(uuid, text, uuid, jsonb, timestamptz)', 'execute') and not has_table_privilege('authenticated', 'commerce_variantes', 'update');
end $$;
-- Concurrence (essai.sh) : 3 pièces, 20 clients en même temps.
select commerce_enregistrer_produits('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b1', jsonb_build_array(essai_produit('Live', jsonb_build_array(essai_variante('S', 'LIVE', 3), essai_variante('M', 'LIVE-M', 100)))), true, 'inventaire', null) \gset ignore_
