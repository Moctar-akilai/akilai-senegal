-- ============================================================================
-- Migration 056 : Module Restaurant, R4 : fidélisation
--  * réglages de fidélisation par établissement (avis Google, seuils des
--    segments automatiques) ;
--  * demandes d'avis Google (une par commande au plus, clics suivis) ;
--  * réclamation signalée sur une commande (aucune demande d'avis ensuite) ;
--  * commande issue d'une relance (campagne « Ça fait longtemps ! ») ;
--  * segments automatiques du Restaurant (segments dynamiques existants,
--    repérés par un code) et campagnes de relance (origine).
-- ============================================================================

alter table public.restaurant_etablissements
  add column if not exists fidelisation jsonb not null default '{}'::jsonb;
comment on column public.restaurant_etablissements.fidelisation is
  'R4 : { avis: { actif, lien, delai_minutes }, inactif_jours, gros_panier } (fidelisation-commun.ts).';

alter table public.restaurant_commandes
  add column if not exists reclamation_le timestamptz,
  add column if not exists campagne_id uuid references public.campagnes(id) on delete set null;
create index if not exists restaurant_commandes_contact_idx on public.restaurant_commandes (gestionnaire_id, contact_id, created_at desc);
create index if not exists restaurant_commandes_campagne_idx on public.restaurant_commandes (campagne_id) where campagne_id is not null;
create index if not exists restaurant_commandes_terminees_idx on public.restaurant_commandes (terminee_le) where statut = 'terminee';

alter table public.campagnes
  add column if not exists origine text,
  add column if not exists etablissement_id uuid references public.restaurant_etablissements(id) on delete set null;
alter table public.campagnes drop constraint if exists campagnes_origine_check;
alter table public.campagnes add constraint campagnes_origine_check check (origine is null or origine in ('relance_restaurant'));

alter table public.segments_contacts
  add column if not exists automatique text;
create unique index if not exists segments_contacts_automatique_unique on public.segments_contacts (gestionnaire_id, automatique) where automatique is not null;
comment on column public.segments_contacts.automatique is
  'Segment tenu à jour par AkilAI (restaurant:<critère>:<établissement>) : non modifiable par le client.';

-- Demandes d'avis Google : une ligne par commande examinée (envoyée, ignorée
-- avec son motif, ou en échec) ; jamais deux demandes pour une commande.
create table if not exists public.restaurant_avis (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  commande_id uuid not null unique references public.restaurant_commandes(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  statut text not null check (statut in ('envoye', 'ignore', 'echec')),
  motif text check (motif is null or char_length(motif) <= 200),
  moyen text check (moyen is null or moyen in ('session', 'modele')),
  jeton text unique check (jeton is null or char_length(jeton) between 16 and 64),
  envoye_le timestamptz,
  clic_le timestamptz,
  nb_clics integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists restaurant_avis_contact_idx on public.restaurant_avis (gestionnaire_id, contact_id, envoye_le desc);
create index if not exists restaurant_avis_gestionnaire_idx on public.restaurant_avis (gestionnaire_id, created_at desc);

alter table public.restaurant_avis enable row level security;
revoke all on public.restaurant_avis from anon, authenticated;
grant select on public.restaurant_avis to authenticated;
grant all on public.restaurant_avis to service_role;
drop policy if exists restaurant_avis_lecture on public.restaurant_avis;
create policy restaurant_avis_lecture on public.restaurant_avis for select to authenticated using (gestionnaire_id = auth.uid());

-- Tâches du module Restaurant : ajout des demandes d'avis à envoyer.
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
      or exists (
           select 1 from public.restaurant_commandes c
            where c.livraison_prestataire in ('uber_direct', 'stuart')
              and ((c.livraison_statut = 'a_creer' and c.livraison_creation_prevue_le is not null and c.livraison_creation_prevue_le <= now())
               or (c.livraison_statut = 'erreur' and coalesce(c.livraison_prochain_essai_le, now()) <= now())
               or (c.livraison_statut = 'creation' and c.livraison_maj_le < now() - interval '5 minutes')
               or (c.livraison_statut in ('recherche', 'vers_restaurant', 'recuperee', 'vers_client')
                   and coalesce(c.livraison_prochaine_verif_le, now()) <= now()))
         )
      -- R4 : demande d'avis Google à envoyer (délai écoulé depuis « terminée »).
      or exists (
           select 1 from public.restaurant_commandes c
             join public.restaurant_etablissements e on e.id = c.etablissement_id
            where c.statut = 'terminee'
              and c.terminee_le > now() - interval '3 days'
              and coalesce((e.fidelisation -> 'avis' ->> 'actif')::boolean, false)
              and c.terminee_le <= now() - make_interval(mins => coalesce((e.fidelisation -> 'avis' ->> 'delai_minutes')::int, 60))
              and not exists (select 1 from public.restaurant_avis a where a.commande_id = c.id)
         );
$$;

revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;
