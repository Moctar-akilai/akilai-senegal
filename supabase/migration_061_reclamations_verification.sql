-- ============================================================================
-- Migration 061 : réclamations vérifiées d'après la commande (test réel du
-- 23/12 à 21:11 : 3 € accordés pour une boisson absente de la commande).
-- Le client choisit les articles de sa commande ; un article absent ne donne
-- aucun geste ; geste plafonné au prix des articles concernés ; photo
-- obligatoire pour la qualité et une erreur ; geste validé par l'équipe
-- avant envoi (réglage, activé par défaut) avec rappel ; transfert au-delà
-- de N réclamations sur J jours ; code annulable tant qu'il n'a pas servi.
-- Réglages : clés de experience.reclamations (valider_gestes,
-- delai_validation_minutes, frequence_max, frequence_jours) : aucune colonne.
-- ============================================================================

alter table public.restaurant_reclamations drop constraint if exists restaurant_reclamations_statut_check;
alter table public.restaurant_reclamations add constraint restaurant_reclamations_statut_check
  check (statut in ('collecte', 'a_valider', 'proposee', 'acceptee', 'refusee', 'transferee'));
alter table public.restaurant_reclamations drop constraint if exists restaurant_reclamations_etape_check;
alter table public.restaurant_reclamations add constraint restaurant_reclamations_etape_check
  check (etape in ('type', 'plats', 'plats_suite', 'photo', 'geste'));

alter table public.restaurant_reclamations
  -- Lignes de la commande choisies par le client : [{ index, nom, quantite, montant, ref_id, type }]
  add column if not exists articles jsonb not null default '[]'::jsonb check (jsonb_typeof(articles) = 'array'),
  -- Articles cités par le client qui ne figurent pas dans la commande.
  add column if not exists absents text[] not null default '{}',
  add column if not exists absent_signale boolean not null default false,
  add column if not exists verifie boolean not null default false,
  -- Réclamations précédentes du client sur la période : [{ numero, type, statut, le }]
  add column if not exists historique jsonb not null default '[]'::jsonb check (jsonb_typeof(historique) = 'array'),
  add column if not exists valide_le timestamptz,
  add column if not exists refuse_le timestamptz,
  add column if not exists rappel_validation_le timestamptz,
  add column if not exists geste_annule_le timestamptz,
  -- Client prévenu de la décision de l'équipe (faux : fenêtre de 24 h fermée).
  add column if not exists client_prevenu boolean;

create index if not exists restaurant_reclamations_a_valider_idx
  on public.restaurant_reclamations (maj_le) where statut = 'a_valider';

-- Type de notification : geste à valider par l'équipe (et rappel).
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur',
  'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee',
  'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee',
  'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande',
  'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur', 'caisse_erreur',
  'commande_caisse_attente', 'livraison_erreur', 'livraison_bascule', 'allergie_commande', 'reclamation_commande',
  'reclamation_geste', 'reclamation_a_valider'
]::text[]));

-- Le job Restaurant passe aussi pour rappeler les gestes à valider.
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
         );
$$;
revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;
