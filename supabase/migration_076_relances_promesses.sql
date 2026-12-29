-- ============================================================================
-- Migration 076 : promesses tenues (29/12, tests de paiement AkilAI Burger)
--  1. Lien de paiement en échec : la commande est gardée « en attente de
--     paiement » et le lien est recréé automatiquement (1, 5 et 15 minutes
--     après le premier échec), puis abandon honnête.
--  2. « Valider la commande » vaut confirmation (empreinte des articles).
--  3. Délai d'acceptation : alertes à mi-délai et 2 minutes avant le refus
--     automatique ; acceptation automatique des commandes payées en option.
--  4. Conversation transférée sans réponse de l'équipe : relance unique.
-- Tables déjà protégées (RLS, GRANT au niveau de la table) : les nouvelles
-- colonnes suivent les droits existants.
-- ============================================================================

alter table public.restaurant_commandes
  add column if not exists lien_relance_le timestamptz,
  add column if not exists lien_essais smallint not null default 0,
  add column if not exists lien_erreur text,
  add column if not exists lien_echec_le timestamptz,
  add column if not exists lien_relance_fin text check (lien_relance_fin in ('cree', 'echec', 'equipe', 'annulee')),
  add column if not exists alerte_acceptation_le timestamptz,
  add column if not exists alerte_finale_le timestamptz,
  add column if not exists acceptee_auto boolean not null default false;

create index if not exists restaurant_commandes_lien_relance_idx
  on public.restaurant_commandes (lien_relance_le) where lien_relance_le is not null;

alter table public.restaurant_paniers
  add column if not exists validation_demandee text;

alter table public.restaurant_etablissements
  add column if not exists acceptation_auto_payees boolean not null default false;

alter table public.conversations
  add column if not exists transfert_relance_le timestamptz;

-- Job Restaurant : relances de lien et alertes d'acceptation en plus.
create or replace function public.restaurant_a_traiter()
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select exists (
           select 1 from public.restaurant_commandes c
             join public.restaurant_etablissements e on e.id = c.etablissement_id
            where c.statut = 'nouvelle'
              and (c.hubrise_statut is null or c.hubrise_alerte_le is null)
              and (coalesce(c.recue_le, c.created_at) < now() - make_interval(mins => e.delai_acceptation_minutes)
                   or (c.alerte_acceptation_le is null
                       and coalesce(c.recue_le, c.created_at) < now() - make_interval(secs => e.delai_acceptation_minutes * 30))
                   or (c.alerte_finale_le is null and e.delai_acceptation_minutes > 4
                       and coalesce(c.recue_le, c.created_at) < now() - make_interval(mins => e.delai_acceptation_minutes - 2)))
         )
      or exists (
           select 1 from public.restaurant_commandes c
            where c.statut = 'attente_paiement'
              and c.lien_relance_le is not null
              and c.lien_relance_le <= now()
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
$function$;
revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;

-- Job de reprise : aussi pour relancer l'équipe sur une conversation
-- transférée restée sans réponse depuis 15 minutes.
create or replace function public.travail_whatsapp_en_attente()
returns boolean
language sql
stable
set search_path to ''
as $$
  select exists (select 1 from public.evenements_webhook_a_reprendre(1))
      or exists (
        select 1
          from public.channel_accounts c
         where c.canal = 'whatsapp'
           and c.statut in ('en_cours', 'en_attente_verification')
           and coalesce(c.derniere_verification_le, c.created_at) < now() - interval '1 minute'
      )
      or exists (
        select 1
          from public.conversations v
         where not v.ia_active
           and v.ia_reprise_prevue_le <= now()
      )
      or exists (
        select 1
          from public.conversations v
         where not v.ia_active
           and v.ia_pause_raison = 'transfert_outil'
           and v.statut <> 'resolu'
           and v.transfert_relance_le is null
           and v.ia_pause_le < now() - interval '15 minutes'
           and v.ia_pause_le > now() - interval '24 hours'
      )
      or exists (select 1 from public.conversations_a_resumer(1));
$$;

-- Types de notification utilisés par le code mais absents de la contrainte
-- (les insertions échouaient sans bruit : alerte de lien de paiement du
-- 29/12, commande modifiée, demande de changement de métier…), plus les
-- types de cette migration (commande à accepter, transfert sans réponse).
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur',
  'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee',
  'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee',
  'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande',
  'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur', 'caisse_erreur', 'commande_caisse_attente',
  'livraison_erreur', 'livraison_bascule', 'allergie_commande', 'reclamation_commande', 'reclamation_geste',
  'reclamation_a_valider',
  'paiement_lien_erreur', 'commande_modifiee', 'modele_metier_propose', 'whatsapp_a_reconnecter',
  'demande_changement_secteur', 'commande_a_accepter', 'transfert_relance'
]::text[]));
