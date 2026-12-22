-- ============================================================================
-- Migration 050 : expédition « Géré par ma caisse / HubRise »
-- ============================================================================
-- Nouveau mode d'expédition dans restaurant_etablissements.livraison (jsonb,
-- expedition = 'caisse', aucun changement de structure) : la caisse de
-- l'établissement gère la livraison via HubRise. AkilAI ne commande aucune
-- course (ni Uber Direct, ni Stuart, ni livreurs) ; il transmet l'adresse,
-- les frais et les instructions dans la commande envoyée à HubRise, et suit
-- les statuts de livraison qui remontent par HubRise (champ delivery de la
-- commande).
--   1. restaurant_commandes.livraison_prestataire accepte 'caisse' (suivi de
--      la livraison de la caisse dans les colonnes communes livraison_*) ;
--   2. restaurant_commandes.livraison_transporteur : transporteur annoncé par
--      la caisse (carrier HubRise) ;
--   3. restaurant_a_traiter() ignore les livraisons gérées par la caisse.
-- Aucune nouvelle table : GRANT et RLS inchangés.
-- ============================================================================

alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_livraison_prestataire_check;
alter table public.restaurant_commandes add constraint restaurant_commandes_livraison_prestataire_check
  check (livraison_prestataire is null or livraison_prestataire in ('uber_direct', 'stuart', 'caisse'));

alter table public.restaurant_commandes
  add column if not exists livraison_transporteur text
    check (livraison_transporteur is null or char_length(livraison_transporteur) <= 120);
comment on column public.restaurant_commandes.livraison_transporteur is
  'Transporteur annoncé par la caisse (carrier HubRise) quand la livraison est gérée par la caisse.';

create or replace function public.restaurant_a_traiter()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.restaurant_commandes c
             join public.restaurant_etablissements e on e.id = c.etablissement_id
            where c.statut = 'nouvelle'
              and coalesce(c.recue_le, c.created_at) < now() - make_interval(mins => e.delai_acceptation_minutes)
              and (c.hubrise_statut is null or c.hubrise_alerte_le is null)
         )
      or exists (
           select 1 from public.restaurant_paniers p
            where p.statut = 'actif'
              and (p.derniere_activite_le < now() - interval '2 hours'
                   or (p.rappel_envoye_le is null and p.derniere_activite_le < now() - interval '1 hour'
                       and jsonb_array_length(p.articles) > 0))
         )
      or exists (select 1 from public.restaurant_paiements r where r.statut = 'en_attente')
      or exists (
           select 1 from public.restaurant_commandes c
            where c.hubrise_statut in ('a_envoyer', 'erreur')
              and coalesce(c.hubrise_prochain_essai_le, c.created_at) <= now()
         )
      or exists (
           select 1 from public.restaurant_hubrise h
             join public.restaurant_etablissements e on e.id = h.etablissement_id
            where h.statut = 'connecte' and e.menu_source = 'hubrise'
              and coalesce(h.prochaine_synchro_le, now()) <= now()
         )
      -- Prestataires de livraison (Uber Direct, Stuart) : course à créer à
      -- l'heure prévue, nouvel essai, ou relecture d'une course en cours
      -- (filet si un webhook manque). Les livraisons gérées par la caisse
      -- (HubRise) ne sont jamais traitées par AkilAI.
      or exists (
           select 1 from public.restaurant_commandes c
            where c.livraison_prestataire in ('uber_direct', 'stuart')
              and ((c.livraison_statut = 'a_creer' and c.livraison_creation_prevue_le is not null and c.livraison_creation_prevue_le <= now())
               or (c.livraison_statut = 'erreur' and coalesce(c.livraison_prochain_essai_le, now()) <= now())
               or (c.livraison_statut = 'creation' and c.livraison_maj_le < now() - interval '5 minutes')
               or (c.livraison_statut in ('recherche', 'vers_restaurant', 'recuperee', 'vers_client')
                   and coalesce(c.livraison_prochaine_verif_le, now()) <= now()))
         );
$$;

revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;
