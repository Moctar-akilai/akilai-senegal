-- Migration 062 : conformité de l'intégration HubRise avec l'Integration
-- Guide (« Online Ordering Solutions », « General Best Practices »).
--  - import du catalogue automatique (callback catalog.update + relecture)
--    ou manuel (bouton seulement), au choix du restaurant ;
--  - pause des appels après un 429 (limites d'appels de HubRise) ;
--  - référence de la charge « frais de service » lue dans le catalogue ;
--  - clients HubRise : un client par contact et par liste de clients, créé
--    ou mis à jour juste avant chaque commande, anonymisé sur « oublie mes
--    informations » ;
--  - alerte quand une commande reste au statut new plus de 5 minutes.

alter table public.restaurant_hubrise
  add column if not exists import_auto boolean not null default true,
  add column if not exists limite_jusqu_au timestamptz,
  add column if not exists charge_service_ref text,
  add column if not exists charge_service_nom text,
  add column if not exists clients_erreur text;

create table if not exists public.restaurant_hubrise_clients (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  customer_list_id text not null,
  customer_id text not null,
  anonymise_le timestamptz,
  maj_le timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (customer_list_id, contact_id)
);
create index if not exists restaurant_hubrise_clients_contact on public.restaurant_hubrise_clients (gestionnaire_id, contact_id);

-- Réservée au serveur : aucune lecture ni écriture par le navigateur.
alter table public.restaurant_hubrise_clients enable row level security;
revoke all on table public.restaurant_hubrise_clients from public, anon, authenticated;
grant all on table public.restaurant_hubrise_clients to service_role;

create or replace function public.restaurant_a_traiter()
returns boolean
language sql
stable security definer
set search_path to ''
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
            where h.statut = 'connecte' and e.menu_source = 'hubrise' and h.import_auto
              and coalesce(h.prochaine_synchro_le, now()) <= now()
         )
      or exists (
           select 1 from public.restaurant_commandes c
            where c.livraison_prestataire in ('uber_direct', 'stuart')
              and ((c.livraison_statut = 'a_creer' and c.livraison_creation_prevue_le is not null and c.livraison_creation_prevue_le <= now())
               or (c.livraison_statut = 'erreur' and coalesce(c.livraison_prochain_essai_le, now()) <= now())
               or (c.livraison_statut = 'creation' and c.livraison_maj_le < now() - interval '5 minutes')
               or (c.livraison_statut in ('recherche', 'vers_restaurant', 'recuperee', 'vers_client')
                   and coalesce(c.livraison_prochaine_verif_le, now()) <= now()))
         )
      or exists (
           select 1 from public.restaurant_commandes c
             join public.restaurant_etablissements e on e.id = c.etablissement_id
            where c.statut = 'terminee'
              and c.terminee_le > now() - interval '3 days'
              and coalesce((e.fidelisation -> 'avis' ->> 'actif')::boolean, false)
              and not coalesce((e.fidelisation -> 'reception' ->> 'actif')::boolean, false)
              and c.terminee_le <= now() - make_interval(mins => coalesce((e.fidelisation -> 'avis' ->> 'delai_minutes')::int, 60))
              and not exists (select 1 from public.restaurant_avis a where a.commande_id = c.id)
         )
      or exists (
           select 1 from public.restaurant_commandes c
             join public.restaurant_etablissements e on e.id = c.etablissement_id
            where coalesce((e.fidelisation -> 'reception' ->> 'actif')::boolean, false)
              and c.created_at > now() - interval '3 days'
              and (
                (c.statut = 'terminee'
                  and c.terminee_le <= now() - make_interval(mins => coalesce((e.fidelisation -> 'reception' ->> 'delai_minutes')::int, 20)))
                or (c.statut in ('acceptee', 'en_preparation', 'prete', 'en_livraison')
                  and coalesce(c.livraison_arrivee_eta,
                               c.pret_estime_le + case when c.mode = 'livraison'
                                                       then make_interval(mins => coalesce((e.livraison ->> 'delai_minutes')::int, 30))
                                                       else interval '0' end)
                      <= now() - make_interval(mins => coalesce((e.fidelisation -> 'reception' ->> 'delai_minutes')::int, 20)))
              )
              and not exists (select 1 from public.restaurant_avis a where a.commande_id = c.id)
         )
      or exists (
           select 1 from public.restaurant_reclamations r
             join public.restaurant_etablissements e on e.id = r.etablissement_id
            where r.statut = 'a_valider'
              and r.rappel_validation_le is null
              and r.maj_le <= now() - make_interval(mins => coalesce((e.experience -> 'reclamations' ->> 'delai_validation_minutes')::int, 30))
         )
      or exists (
           select 1 from public.restaurant_commandes c
            where c.hubrise_statut = 'envoyee'
              and c.hubrise_statut_caisse = 'new'
              and c.hubrise_alerte_le is null
              and c.statut = 'nouvelle'
              and c.hubrise_envoyee_le <= now() - interval '5 minutes'
              and c.hubrise_envoyee_le > now() - interval '12 hours'
         );
$$;

revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;
