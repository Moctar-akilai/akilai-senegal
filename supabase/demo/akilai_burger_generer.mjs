// Génère supabase/demo/akilai_burger_donnees.sql depuis akilai-burger-menu.json.
// Usage : node supabase/demo/akilai_burger_generer.mjs
// Le SQL embarque le JSON du menu et fait les insertions en PL/pgSQL.
// Identifiants stables (md5 du compte, de l'établissement et de la clé) :
// rejouable, met à jour sans dupliquer.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ici = dirname(fileURLToPath(import.meta.url));
const menu = JSON.parse(readFileSync(join(ici, "akilai-burger-menu.json"), "utf8"));
delete menu._commentaire;
const json = JSON.stringify(menu).replace(/'/g, "''");

const sql = `-- Restaurant de démonstration « AkilAI Burger » (généré par akilai_burger_generer.mjs depuis akilai-burger-menu.json, ne pas modifier à la main).
-- Deux établissements sur le numéro de démo +33 6 59 88 81 91 (channel_accounts 45f4ec7e…), menu géré dans AkilAI (pas HubRise).
-- Rejouable : met à jour sans dupliquer. « Restaurant test Akilai » (025b7c2b…, HubRise) : seulement mis en pause en fin de script.
do $demo$
declare
  g constant uuid := '26e63c82-5b7b-427d-99d2-c1ee71656dd1';
  numero constant uuid := '45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9';
  m constant jsonb := '${json}'::jsonb;
  e jsonb; x jsonb; i int := 0; n int;
  eid uuid; aid uuid;
  experience constant jsonb := '{"ton":"tutoiement","ventes":{"mode":"les_deux","suggestion_generale":null},"offres":{"codes":[],"bienvenue":{"actif":true,"type":"pourcentage","valeur":10,"minimum":15},"produit_offert":{"actif":false,"seuil":0,"produit_id":null}},"frais_service":{"livraison":null,"sur_place":null,"a_emporter":null},"messages":{},"accueil":{"actif":true,"texte":null}}'::jsonb;
  -- Règle France : livraison payée en ligne avant l'envoi en cuisine ; « en ligne » non réglé :
  -- les valeurs par défaut du pays s'appliquent à la connexion de la clé Stripe test.
  paiement constant jsonb := '{"sur_place":true,"a_la_livraison":false,"lien_actif":false,"lien_texte":null,"delai_lien_minutes":30,"rappel_minutes":10}'::jsonb;
begin
  for e in select * from jsonb_array_elements(m->'etablissements') loop
    eid := md5('akilai-burger:' || g || ':' || (e->>'cle'))::uuid;
    aid := md5('akilai-burger:' || g || ':' || (e->>'cle') || ':adresse')::uuid;
    insert into adresses_entreprise (id, gestionnaire_id, nom, adresse, lien_maps, latitude, longitude, position)
      values (aid, g, e->>'nom', e->>'adresse', 'https://www.google.com/maps/search/?api=1&query=' || replace(replace(e->>'adresse', ' ', '%20'), ',', '%2C'), (e->>'latitude')::float8, (e->>'longitude')::float8, 10 + i)
      on conflict (id) do update set nom = excluded.nom, adresse = excluded.adresse, lien_maps = excluded.lien_maps, latitude = excluded.latitude, longitude = excluded.longitude, updated_at = now();
    insert into restaurant_etablissements (id, gestionnaire_id, nom, adresse_id, devise, fuseau_horaire, horaires_mode, horaires_commande, debut_service_soir, position,
        commandes_actives, modes, preparation_minutes, intervalle_retrait_minutes, delai_acceptation_minutes, acceptation_auto_payees, livraison, paiement, channel_account_id, menu_source, experience)
      values (eid, g, e->>'nom', aid, 'EUR', 'Europe/Paris', 'ouverture', '{}'::jsonb, '18:00', 1 + i, true, array['livraison','a_emporter','sur_place']::text[], 15, 15, 10, true,
        jsonb_build_object('zones', (select jsonb_agg(jsonb_build_object('id', left(e->>'cle', 4) || 'z' || k, 'nom', z->>'nom', 'type', 'rayon', 'rayon_km', (z->>'rayon_km')::numeric, 'valeurs', '[]'::jsonb, 'frais', (z->>'frais')::numeric) order by k)
            from jsonb_array_elements(e->'zones') with ordinality as t(z, k)),
          'minimum', 10, 'seuil_gratuit', 30, 'delai_minutes', 25, 'expedition', 'livreurs', 'livreurs', '[]'::jsonb, 'prestataire', null, 'frais_mode', 'zones', 'choix_prestataire', 'priorite', 'stuart_colis', 'small'),
        paiement, numero, 'akilai', experience)
      on conflict (id) do update set nom = excluded.nom, adresse_id = excluded.adresse_id, livraison = excluded.livraison, channel_account_id = excluded.channel_account_id, menu_source = 'akilai', acceptation_auto_payees = true, updated_at = now();

    n := 0;
    for x in select * from jsonb_array_elements(m->'groupes') loop
      insert into restaurant_groupes_options (id, gestionnaire_id, etablissement_id, nom, choix, obligatoire, minimum, maximum, options, position)
        values (md5('akilai-burger:' || eid || ':groupe:' || (x->>'cle'))::uuid, g, eid, x->>'nom', x->>'choix', (x->>'obligatoire')::boolean, (x->>'minimum')::int, (x->>'maximum')::int,
          (select jsonb_agg(jsonb_build_object('id', left(x->>'cle', 3) || k, 'nom', o->>'nom', 'prix', (o->>'prix')::numeric, 'rupture', coalesce((o->>'rupture')::boolean, false), 'ref', o->>'ref') order by k)
             from jsonb_array_elements(x->'options') with ordinality as t(o, k)), n)
        on conflict (id) do update set nom = excluded.nom, choix = excluded.choix, obligatoire = excluded.obligatoire, minimum = excluded.minimum, maximum = excluded.maximum, options = excluded.options, position = excluded.position, updated_at = now();
      n := n + 1;
    end loop;

    n := 0;
    for x in select * from jsonb_array_elements(m->'categories') loop
      insert into restaurant_categories (id, gestionnaire_id, etablissement_id, nom, description, position)
        values (md5('akilai-burger:' || eid || ':categorie:' || (x->>'cle'))::uuid, g, eid, x->>'nom', x->>'description', n)
        on conflict (id) do update set nom = excluded.nom, description = excluded.description, position = excluded.position, updated_at = now();
      n := n + 1;
    end loop;

    n := 0;
    for x in select * from jsonb_array_elements(m->'produits') loop
      insert into restaurant_produits (id, gestionnaire_id, etablissement_id, categorie_id, nom, description, prix, taux_tva, position, mentions, allergenes, service, jours, statut, groupes_options, suggestions, ref_caisse)
        values (md5('akilai-burger:' || eid || ':produit:' || (x->>'cle'))::uuid, g, eid, md5('akilai-burger:' || eid || ':categorie:' || (x->>'categorie'))::uuid,
          x->>'nom', x->>'description', (x->>'prix')::numeric, 10, n,
          coalesce(array(select jsonb_array_elements_text(x->'mentions')), '{}'), coalesce(array(select jsonb_array_elements_text(x->'allergenes')), '{}'),
          coalesce(x->>'service', 'journee'), array[1,2,3,4,5,6,7], coalesce(x->>'statut', 'en_vente'),
          coalesce(array(select md5('akilai-burger:' || eid || ':groupe:' || c)::uuid from jsonb_array_elements_text(x->'groupes') as c), '{}'),
          coalesce(array(select md5('akilai-burger:' || eid || ':produit:' || c)::uuid from jsonb_array_elements_text(x->'suggestions') as c), '{}'),
          x->>'ref')
        on conflict (id) do update set categorie_id = excluded.categorie_id, nom = excluded.nom, description = excluded.description, prix = excluded.prix, position = excluded.position,
          mentions = excluded.mentions, allergenes = excluded.allergenes, service = excluded.service, statut = excluded.statut, groupes_options = excluded.groupes_options,
          suggestions = excluded.suggestions, ref_caisse = excluded.ref_caisse, updated_at = now();
      n := n + 1;
    end loop;

    n := 0;
    for x in select * from jsonb_array_elements(m->'formules') loop
      insert into restaurant_formules (id, gestionnaire_id, etablissement_id, nom, description, prix, taux_tva, etapes, service, jours, statut, position, ref_caisse)
        values (md5('akilai-burger:' || eid || ':formule:' || (x->>'cle'))::uuid, g, eid, x->>'nom', x->>'description', (x->>'prix')::numeric, 10,
          (select jsonb_agg(jsonb_build_object('id', 'e' || k, 'nom', s->>'nom', 'quantite', (s->>'quantite')::int,
              'produits', (select jsonb_agg(jsonb_build_object('produit_id', md5('akilai-burger:' || eid || ':produit:' || (p->>0))::uuid, 'supplement', (p->>1)::numeric)) from jsonb_array_elements(s->'produits') as p)) order by k)
             from jsonb_array_elements(x->'etapes') with ordinality as t(s, k)),
          'journee', array[1,2,3,4,5,6,7], 'en_vente', n, x->>'ref')
        on conflict (id) do update set nom = excluded.nom, description = excluded.description, prix = excluded.prix, etapes = excluded.etapes, position = excluded.position, ref_caisse = excluded.ref_caisse, updated_at = now();
      n := n + 1;
    end loop;
    i := i + 1;
  end loop;

  -- « Restaurant test Akilai » (HubRise, audit) : commandes en pause, réactivables dans Réglages → Commandes.
  -- Menu et connexion HubRise inchangés.
  update restaurant_etablissements set commandes_actives = false, updated_at = now() where id = '025b7c2b-be24-44d7-a12d-b8dffab9d016' and gestionnaire_id = g;
end
$demo$;
`;

writeFileSync(join(ici, "akilai_burger_donnees.sql"), sql);
console.log(`akilai_burger_donnees.sql : ${sql.length} caractères`);
