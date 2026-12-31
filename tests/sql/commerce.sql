-- Essai des migrations 082 à 088 sur une base vide (tests/sql/essai.sh).
\set ON_ERROR_STOP 1
create role anon; create role authenticated; create role service_role;
create schema auth; create function auth.uid() returns uuid language sql as 'select null::uuid';
create schema storage; create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table profils(id uuid primary key);
create table channel_accounts(id uuid primary key);
create table restaurant_etablissements(id uuid primary key default gen_random_uuid(), gestionnaire_id uuid, nom text, channel_account_id uuid, commandes_actives boolean not null default false, preparation_minutes int default 20, intervalle_retrait_minutes int default 15, delai_acceptation_minutes int not null default 10, cadence_max_par_creneau int, livraison jsonb default '{}', paiement jsonb default '{}', paiement_connecte text);
create table restaurant_paniers(id uuid primary key default gen_random_uuid(), statut text default 'actif', derniere_activite_le timestamptz default now(), etape_attendue text);
create table mouvements_credits(id uuid primary key default gen_random_uuid(), module text);
create table restaurant_commandes(id uuid primary key default gen_random_uuid(), gestionnaire_id uuid, etablissement_id uuid references restaurant_etablissements on delete set null, statut text, created_at timestamptz default now(), recue_le timestamptz, alerte_finale_le timestamptz, acceptee_le timestamptz, payee_le timestamptz, rembourse_le timestamptz, paiement_statut text, demonstration boolean not null default false);
create table parametres_compte(gestionnaire_id uuid, modules_actifs text[]);
create table offres_abonnement(code text primary key, nom text, famille text, description text, prix_mensuel_xof numeric, prix_mensuel_eur numeric, prix_commande_xof numeric, prix_commande_eur numeric, actif boolean default true, ordre int);
create table factures_abonnement(id uuid primary key default gen_random_uuid(), gestionnaire_id uuid);
create table commandes_facturees(commande_id uuid primary key references restaurant_commandes on delete cascade, facture_id uuid);
\i supabase/migration_082_socle_commerce.sql
\i supabase/migration_083_commerce_catalogue.sql
\i supabase/migration_083_commerce_catalogue.sql
\i supabase/migration_084_formules_par_metier.sql
\i supabase/migration_084_formules_par_metier.sql
-- Forme réelle de la fonction de la tâche commune (condition à ajouter une fois).
create function restaurant_demo_a_traiter() returns boolean language sql as 'select false';
create function restaurant_a_traiter() returns boolean language sql as $$
  select public.restaurant_demo_a_traiter() or exists (select 1 from public.restaurant_paniers p
    where p.statut = 'actif' and p.derniere_activite_le < now() - interval '1 hour')
$$;
\i supabase/migration_085_commerce_commandes.sql
\i supabase/migration_085_commerce_commandes.sql
\i supabase/migration_087_commerce_flow.sql
\i supabase/migration_087_commerce_flow.sql
\i supabase/migration_088_completer_commande.sql
\i supabase/migration_088_completer_commande.sql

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
  alter table restaurant_commandes disable trigger commerce_commande_creee;
  insert into restaurant_commandes(gestionnaire_id, etablissement_id, statut, acceptee_le) values (g, a, 'terminee', '2026-12-10'), (g, b, 'terminee', '2026-12-10'), (g, b, 'terminee', '2026-12-11');
  insert into factures_abonnement(gestionnaire_id) values (g) returning id into f;
  assert (select nombre from figer_commandes_facturees(f, '2026-12-01', '2027-01-01', 'restaurant')) = 1;
  assert (select nombre from figer_commandes_facturees(f, '2026-12-01', '2027-01-01', 'commerce') where metier = 'commerce') = 2;
  alter table restaurant_commandes enable trigger commerce_commande_creee;
  assert not has_function_privilege('authenticated', 'commerce_reserver(uuid, text, uuid, jsonb, timestamptz)', 'execute') and not has_table_privilege('authenticated', 'commerce_variantes', 'update');
end $$;

-- Étape C2 : le statut d'une commande de boutique tient le stock à jour.
do $$
declare
  g uuid := '00000000-0000-4000-8000-000000000001'; b uuid := '00000000-0000-4000-8000-0000000000b1'; a uuid := '00000000-0000-4000-8000-0000000000a1';
  p uuid; v uuid; c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); c3 uuid := gen_random_uuid(); s text;
begin
  select produit_id into p from commerce_enregistrer_produits(g, b, jsonb_build_array(essai_produit('Pagne', jsonb_build_array(essai_variante('S', 'PAGNE', 5)))), true, 'inventaire', g);
  select id into v from commerce_variantes where sku = 'PAGNE';
  -- Pas de commande sans réservation ; un restaurant n'est pas concerné.
  begin insert into restaurant_commandes(id, gestionnaire_id, etablissement_id, statut) values (c1, g, b, 'nouvelle'); raise exception 'ECHEC sans réservation'; exception when check_violation then null; end;
  insert into restaurant_commandes(gestionnaire_id, etablissement_id, statut) values (g, a, 'nouvelle');
  -- Confirmée : réservation durable. Refusée : libérée, une seule fois.
  perform commerce_reserver(g, 'commande', c1, jsonb_build_array(jsonb_build_object('variante_id', v, 'quantite', 2)), now() + interval '10 minutes');
  insert into restaurant_commandes(id, gestionnaire_id, etablissement_id, statut) values (c1, g, b, 'attente_paiement');
  assert (select expire_le is null from commerce_reservations where reference = c1) and (select reserve from commerce_variantes where id = v) = 2;
  update restaurant_commandes set statut = 'annulee' where id = c1;
  assert (select stock = 5 and reserve = 0 from commerce_variantes where id = v), 'paiement non reçu';
  update restaurant_commandes set statut = 'refusee' where id = c1;
  assert (select stock = 5 and reserve = 0 from commerce_variantes where id = v), 'libérée une seule fois';
  -- Commande complétée : réservation remplacée, tout ou rien ; plus rien à
  -- remplacer une fois la commande annulée.
  assert (commerce_remplacer_reservation(g, c1, jsonb_build_array(jsonb_build_object('variante_id', v, 'quantite', 1))) ->> 'ferme')::boolean;
  c1 := gen_random_uuid();
  perform commerce_reserver(g, 'commande', c1, jsonb_build_array(jsonb_build_object('variante_id', v, 'quantite', 2)), now() + interval '10 minutes');
  insert into restaurant_commandes(id, gestionnaire_id, etablissement_id, statut) values (c1, g, b, 'attente_paiement');
  assert (commerce_remplacer_reservation(g, c1, jsonb_build_array(jsonb_build_object('variante_id', v, 'quantite', 5))) ->> 'ok')::boolean;
  assert (select stock = 5 and reserve = 5 from commerce_variantes where id = v) and (select count(*) = 1 and bool_and(expire_le is null) from commerce_reservations where reference = c1 and statut = 'active'), 'complétée';
  assert commerce_remplacer_reservation(g, c1, jsonb_build_array(jsonb_build_object('variante_id', v, 'quantite', 6))) = jsonb_build_object('ok', false, 'manquants', jsonb_build_array(jsonb_build_object('variante_id', v, 'disponible', 5)));
  assert (select reserve from commerce_variantes where id = v) = 5 and (select sum(quantite) from commerce_reservations where reference = c1 and statut = 'active') = 5, 'réservation gardée';
  update restaurant_commandes set statut = 'annulee' where id = c1;
  assert (select stock = 5 and reserve = 0 from commerce_variantes where id = v);
  -- Payée, acceptée, prête : toujours réservée ; partie : sortie du stock.
  perform commerce_reserver(g, 'commande', c2, jsonb_build_array(jsonb_build_object('variante_id', v, 'quantite', 3)), now() + interval '10 minutes');
  insert into restaurant_commandes(id, gestionnaire_id, etablissement_id, statut) values (c2, g, b, 'attente_paiement');
  foreach s in array array['nouvelle', 'acceptee', 'prete'] loop
    update restaurant_commandes set statut = s where id = c2;
    assert (select stock = 5 and reserve = 3 from commerce_variantes where id = v), s;
  end loop;
  update restaurant_commandes set statut = 'en_livraison' where id = c2;
  update restaurant_commandes set statut = 'terminee' where id = c2;
  assert (select stock = 2 and reserve = 0 from commerce_variantes where id = v), 'sortie une seule fois';
  assert (select count(*) from commerce_mouvements_stock where reference = c2 and type = 'vente' and delta = -3) = 1;
  -- Réservation sans commande (panne entre les deux) : rendue par la tâche.
  assert not commerce_a_traiter() and not restaurant_a_traiter();
  perform commerce_reserver(g, 'commande', c3, jsonb_build_array(jsonb_build_object('variante_id', v, 'quantite', 2)), now() - interval '1 second');
  assert restaurant_a_traiter();
  perform commerce_expirer_reservations();
  assert (select reserve from commerce_variantes where id = v) = 0 and not commerce_a_traiter();
  -- Dernier rappel à 90 % du délai d'acceptation ; 48 h au plus, restaurant 60 min.
  update restaurant_etablissements set delai_acceptation_minutes = 100 where id = b;
  begin update restaurant_etablissements set delai_acceptation_minutes = 100 where id = a; raise exception 'ECHEC délai'; exception when check_violation then null; end;
  perform commerce_reserver(g, 'commande', c3, jsonb_build_array(jsonb_build_object('variante_id', v, 'quantite', 1)), now() + interval '10 minutes');
  insert into restaurant_commandes(id, gestionnaire_id, etablissement_id, statut, recue_le) values (gen_random_uuid(), g, a, 'nouvelle', now() - interval '91 minutes'), (c3, g, b, 'nouvelle', now() - interval '89 minutes');
  assert not commerce_a_traiter();
  update restaurant_commandes set recue_le = now() - interval '91 minutes' where id = c3;
  assert commerce_a_traiter();
  -- Ce que l'assistant propose : rien d'épuisé ni de masqué.
  update restaurant_commandes set statut = 'terminee', alerte_finale_le = now() where id = c3;
  assert (select count(*) from commerce_produits_disponibles(g, b, array['pagne'], null, false, 10, 0)) = 1 and (select nombre from commerce_rayons_disponibles(g, b) where rayon_id is null) >= 1;
  perform commerce_ajuster_stock(g, v, 'inventaire', 0, null, g);
  assert (select count(*) from commerce_produits_disponibles(g, b, array['pagne'], null, false, 10, 0)) = 0;
  -- Étapes du panier refusées avant la 085.
  insert into restaurant_paniers(etape_attendue) values ('nom'), ('adresse_habituelle'), ('variante');
  -- Panier de boutique : ni rappel ni expiration à 2 h, expiré à 24 h.
  insert into restaurant_paniers(metier, derniere_activite_le) values ('commerce', now() - interval '3 hours');
  assert not restaurant_a_traiter();
  update restaurant_paniers set derniere_activite_le = now() - interval '25 hours' where metier = 'commerce';
  assert restaurant_a_traiter();
  update restaurant_paniers set statut = 'expire' where metier = 'commerce';
  insert into restaurant_paniers(derniere_activite_le) values (now() - interval '3 hours');
  assert restaurant_a_traiter();
end $$;
-- Concurrence (essai.sh) : 3 pièces, 20 clients en même temps.
select commerce_enregistrer_produits('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b1', jsonb_build_array(essai_produit('Live', jsonb_build_array(essai_variante('S', 'LIVE', 3), essai_variante('M', 'LIVE-M', 100)))), true, 'inventaire', null) \gset ignore_
