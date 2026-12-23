-- Migration 059 : suite du test réel de la mémoire client (23/12, 19:36).
--  * allergie signalée par le client alors qu'une de ses commandes est en
--    cours : alertes gardées sur la commande (carte en évidence) ;
--  * message de bonne réception après la livraison (ou l'heure d'arrivée
--    estimée), qui remplace la demande d'avis seule quand il est activé ;
--    une réponse qui signale un problème marque la commande « Réclamation »
--    et transfère la conversation à l'équipe ;
--  * nouveaux types de notification.
-- Réglages (jsonb existants, sans colonne) : fidelisation.reception
-- { actif, delai_minutes }, paiement.rappel_minutes, experience.messages.reception.

alter table public.restaurant_commandes
  add column if not exists alertes_allergie jsonb not null default '[]',
  add column if not exists allergie_signalee_le timestamptz;
alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_alertes_allergie_check;
alter table public.restaurant_commandes add constraint restaurant_commandes_alertes_allergie_check
  check (jsonb_typeof(alertes_allergie) = 'array' and jsonb_array_length(alertes_allergie) <= 20);

alter table public.restaurant_avis
  add column if not exists nature text not null default 'avis',
  add column if not exists conversation_id uuid references public.conversations(id) on delete set null,
  add column if not exists reponse_le timestamptz,
  add column if not exists probleme_signale boolean not null default false;
alter table public.restaurant_avis drop constraint if exists restaurant_avis_nature_check;
alter table public.restaurant_avis add constraint restaurant_avis_nature_check check (nature in ('avis', 'reception'));
create index if not exists restaurant_avis_conversation_idx on public.restaurant_avis (conversation_id, envoye_le desc) where conversation_id is not null;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur',
  'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee',
  'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee',
  'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande',
  'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur', 'caisse_erreur',
  'commande_caisse_attente', 'livraison_erreur', 'livraison_bascule', 'allergie_commande', 'reclamation_commande'
]::text[]));

-- Le job Restaurant passe aussi pour les messages de bonne réception dus
-- (après « terminée », ou après l'heure d'arrivée estimée si la commande
-- n'a jamais été passée en terminée).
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
         );
$$;
revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;
