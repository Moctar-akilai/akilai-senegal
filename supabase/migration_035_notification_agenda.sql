-- ============================================================================
-- Migration 035 : notification « Google Agenda déconnecté ».
-- L'assistant n'annonce plus de rendez-vous sans succès de l'outil d'agenda ;
-- quand Google Agenda est absent, en erreur ou refusé par Google, l'outil
-- n'est pas proposé et l'entreprise est prévenue (une fois par 24 h au plus,
-- lien vers /dashboard/integrations).
-- Aucune nouvelle table ni colonne : seule la liste des types change.
-- ============================================================================

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte',
  'whatsapp_erreur', 'transfert_humain', 'alerte_numero', 'meta_a_reconnecter',
  'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles',
  'publication_a_valider', 'publication_validee', 'publication_refusee', 'publication_echec',
  'publication_a_confirmer', 'publication_publiee', 'compte_publication_a_reconnecter',
  'google_agenda_deconnecte'
]));
