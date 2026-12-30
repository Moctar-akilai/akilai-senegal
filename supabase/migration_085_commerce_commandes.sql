-- ============================================================================
-- Module Commerce, étape C2 : commande sur WhatsApp, paiement, livraison,
-- suivi du client et écran Commandes.
--   1. réglages de la boutique, délai annoncé au client, délai d'acceptation
--      jusqu'à 48 h pour une boutique (60 min pour un restaurant, inchangé) ;
--   2. panier : article en cours de choix (taille, couleur) et étapes « nom »
--      et « adresse_habituelle », que le code enregistre depuis la migration
--      057 mais que la contrainte de la 054 refusait (étape jamais gardée,
--      restaurants compris) ;
--   3. stock : une commande de boutique n'existe pas sans réservation, et son
--      statut libère ou sort le stock, quel que soit le chemin (refus,
--      paiement non reçu, annulation, lien impossible à créer) ;
--   4. rayons et produits réellement disponibles, pour l'assistant ;
--   5. tâche de chaque minute : dernier rappel d'acceptation d'une boutique,
--      réservations oubliées.
-- Rejouable sans effet.
-- ============================================================================

-- 1. Réglages ------------------------------------------------------------------
alter table public.restaurant_etablissements add column if not exists reglages_commerce jsonb not null default '{}'::jsonb;
alter table public.restaurant_commandes add column if not exists delai_annonce text;
alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_delai_annonce_check;
alter table public.restaurant_commandes add constraint restaurant_commandes_delai_annonce_check check (delai_annonce is null or char_length(delai_annonce) <= 80);

alter table public.restaurant_etablissements drop constraint if exists restaurant_etablissements_reglages_check;
alter table public.restaurant_etablissements add constraint restaurant_etablissements_reglages_check check (
  preparation_minutes between 0 and 240
  and intervalle_retrait_minutes in (15, 30, 60)
  and delai_acceptation_minutes >= 2 and delai_acceptation_minutes <= case when metier = 'commerce' then 2880 else 60 end
  and (cadence_max_par_creneau is null or cadence_max_par_creneau between 1 and 200)
  and jsonb_typeof(livraison) = 'object'
  and jsonb_typeof(paiement) = 'object'
  and jsonb_typeof(reglages_commerce) = 'object'
  and (paiement_connecte is null or paiement_connecte in ('stripe', 'flutterwave', 'paydunya'))
);
-- Boutiques déjà créées (jamais réglées) : 24 h pour accepter une commande.
update public.restaurant_etablissements set delai_acceptation_minutes = 1440 where metier = 'commerce' and not commandes_actives and delai_acceptation_minutes = 10;

alter table public.mouvements_credits drop constraint if exists mouvements_credits_module_check;
alter table public.mouvements_credits add constraint mouvements_credits_module_check
  check (module in ('whatsapp_modele', 'campagne', 'rappel_rendez_vous', 'manuel', 'autre', 'ia', 'restaurant', 'commerce'));

-- 2. Panier --------------------------------------------------------------------
alter table public.restaurant_paniers add column if not exists produit_en_cours jsonb;
-- Panier de boutique : gardé 24 h, sans rappel (étape C5).
alter table public.restaurant_paniers add column if not exists metier text not null default 'restaurant';
alter table public.restaurant_paniers drop constraint if exists restaurant_paniers_metier_check;
alter table public.restaurant_paniers add constraint restaurant_paniers_metier_check check (metier in ('restaurant', 'commerce'));
alter table public.restaurant_paniers drop constraint if exists restaurant_paniers_etape_attendue_check;
alter table public.restaurant_paniers add constraint restaurant_paniers_etape_attendue_check check (
  etape_attendue is null or etape_attendue in (
    'articles', 'mode', 'adresse_habituelle', 'nom', 'adresse', 'code_postal', 'quartier', 'hors_zone', 'position',
    'confirmation_adresse', 'telephone', 'minimum', 'creneau', 'sur_place_ferme', 'paiement', 'recapitulatif',
    'confirmation', 'vente', 'variante'
  )
);

-- 3. Stock d'une commande --------------------------------------------------------
-- Réservation posée par commerce_reserver() à la confirmation du client, avec
-- une échéance courte ; l'enregistrement de la commande la rend durable.
create or replace function public.commerce_suivre_commande()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.commerce_reservations r set expire_le = null, updated_at = now()
     where r.gestionnaire_id = new.gestionnaire_id and r.origine = 'commande' and r.reference = new.id and r.statut = 'active';
    if not found then
      raise exception 'Commande de boutique sans réservation de stock.' using errcode = '23514';
    end if;
  elsif new.statut in ('refusee', 'annulee') then
    perform public.commerce_cloturer_reservation(new.gestionnaire_id, 'commande', new.id, 'liberee');
  elsif new.statut in ('en_livraison', 'terminee') then
    perform public.commerce_cloturer_reservation(new.gestionnaire_id, 'commande', new.id, 'confirmee');
  end if;
  return null;
end;
$$;
drop trigger if exists commerce_commande_creee on public.restaurant_commandes;
create trigger commerce_commande_creee after insert on public.restaurant_commandes
  for each row when (new.metier = 'commerce') execute function public.commerce_suivre_commande();
drop trigger if exists commerce_commande_statut on public.restaurant_commandes;
create trigger commerce_commande_statut after update of statut on public.restaurant_commandes
  for each row when (new.metier = 'commerce' and old.statut is distinct from new.statut) execute function public.commerce_suivre_commande();

-- 4. Ce que l'assistant peut proposer ----------------------------------------------
-- Produits en vente dont au moins une variante est disponible.
create or replace function public.commerce_produits_disponibles(
  p_gestionnaire uuid, p_etablissement uuid, p_mots text[], p_rayon uuid, p_sans_rayon boolean, p_limite integer, p_decalage integer
)
returns table (produit_id uuid, total bigint)
language sql
stable
security definer
set search_path to ''
as $$
  select p.id, count(*) over ()
    from public.commerce_produits p left join public.commerce_rayons r on r.id = p.rayon_id
   where p.gestionnaire_id = p_gestionnaire and p.etablissement_id = p_etablissement and p.statut = 'en_vente'
     and (p_rayon is null or p.rayon_id = p_rayon)
     and (not p_sans_rayon or p.rayon_id is null)
     and not exists (select 1 from unnest(p_mots) m where position(m in p.recherche) = 0)
     and exists (select 1 from public.commerce_variantes v where v.produit_id = p.id and v.actif and (not p.suivi_stock or v.stock > v.reserve))
   order by r.position nulls last, p.position, p.id
   limit p_limite offset p_decalage;
$$;
create or replace function public.commerce_rayons_disponibles(p_gestionnaire uuid, p_etablissement uuid)
returns table (rayon_id uuid, nom text, nombre bigint)
language sql
stable
security definer
set search_path to ''
as $$
  select r.id, r.nom, count(*)
    from public.commerce_produits p left join public.commerce_rayons r on r.id = p.rayon_id
   where p.gestionnaire_id = p_gestionnaire and p.etablissement_id = p_etablissement and p.statut = 'en_vente'
     and exists (select 1 from public.commerce_variantes v where v.produit_id = p.id and v.actif and (not p.suivi_stock or v.stock > v.reserve))
   group by r.id, r.nom, r.position
   order by r.position nulls last, r.nom;
$$;

-- 5. Tâche de chaque minute ---------------------------------------------------------
create or replace function public.commerce_a_traiter()
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (select 1 from public.commerce_reservations r where r.statut = 'active' and r.expire_le is not null and r.expire_le <= now())
      or exists (select 1 from public.restaurant_paniers p where p.metier = 'commerce' and p.statut = 'actif' and p.derniere_activite_le < now() - interval '24 hours')
      or exists (
           select 1 from public.restaurant_commandes c join public.restaurant_etablissements e on e.id = c.etablissement_id
            where c.metier = 'commerce' and c.statut = 'nouvelle' and c.alerte_finale_le is null
              and coalesce(c.recue_le, c.created_at) < now() - make_interval(secs => e.delai_acceptation_minutes * 54)
         );
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'commerce_suivre_commande()', 'commerce_a_traiter()', 'commerce_rayons_disponibles(uuid, uuid)',
    'commerce_produits_disponibles(uuid, uuid, text[], uuid, boolean, integer, integer)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

-- restaurant_a_traiter() (tâche commune) : une condition ajoutée, le reste de
-- la fonction est repris tel qu'il est en base.
do $$
declare
  def text;
begin
  if to_regprocedure('public.restaurant_a_traiter()') is null then return; end if;
  def := pg_get_functiondef('public.restaurant_a_traiter()'::regprocedure);
  if position('commerce_a_traiter' in def) > 0 then return; end if;
  if position('select public.restaurant_demo_a_traiter() or' in def) = 0 then
    raise exception 'restaurant_a_traiter() a changé : condition de la boutique non ajoutée';
  end if;
  def := replace(def, 'select public.restaurant_demo_a_traiter() or', 'select public.restaurant_demo_a_traiter() or public.commerce_a_traiter() or');
  -- Un panier de boutique n'a ni rappel ni expiration à 2 h.
  def := regexp_replace(def, '(from public\.restaurant_paniers p\s+where )', '\1p.metier = ''restaurant'' and ', 'g');
  execute def;
end;
$$;
