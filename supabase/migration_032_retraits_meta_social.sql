-- ============================================================================
-- Migration 032 : type d'événement dédié aux messages retirés (« unsent »)
-- de l'app AkilAI Social (Instagram, Messenger).
--
-- Un retrait est enregistré une seule fois (identifiant retire:<mid>,
-- contrainte unique existante fournisseur + identifiant_fournisseur) avec le
-- type « retrait », au lieu de « message_entrant » puis « autre ».
-- Aucune nouvelle table ni colonne : pas de GRANT ni de RLS à ajouter.
-- ============================================================================

alter table public.webhook_events drop constraint if exists webhook_events_type_evenement_check;
alter table public.webhook_events add constraint webhook_events_type_evenement_check
  check (type_evenement = any (array['message','message_entrant','echo','statut','autre','historique','contacts','compte','commentaire','retrait']));

-- Retraits déjà reçus (identifiant retire:<mid>) : reclassés.
update public.webhook_events
   set type_evenement = 'retrait'
 where fournisseur = 'meta_social'
   and identifiant_fournisseur like 'retire:%'
   and type_evenement <> 'retrait';
