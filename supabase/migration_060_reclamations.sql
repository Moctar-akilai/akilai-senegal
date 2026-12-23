-- ============================================================================
-- Migration 060 : réclamations après une commande (module Restaurant).
-- Réglage par établissement dans restaurant_etablissements.experience
-- (clé « reclamations » : mode equipe | mixte | assistant, gestes par type de
-- problème, plafond, période) : aucune colonne nouvelle pour les réglages.
-- ============================================================================

create table if not exists public.restaurant_reclamations (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  commande_id uuid not null references public.restaurant_commandes(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  mode text not null check (mode in ('equipe', 'mixte', 'assistant')),
  -- collecte : l'assistant recueille les détails ; proposee : geste proposé,
  -- réponse attendue ; acceptee : geste accordé ; transferee : équipe.
  statut text not null default 'collecte' check (statut in ('collecte', 'proposee', 'acceptee', 'transferee')),
  etape text check (etape in ('type', 'plats', 'photo', 'geste')),
  type text check (type in ('manquant', 'erreur', 'retard', 'qualite')),
  description text not null default '' check (char_length(description) <= 1000),
  plats text[] not null default '{}',
  photos text[] not null default '{}',
  remboursement_demande boolean not null default false,
  -- { type, code, montant_type?, valeur?, plafond?, produit_id?, produit_nom?, cout, devise, expire_le }
  geste jsonb check (geste is null or jsonb_typeof(geste) = 'object'),
  motif_transfert text,
  resume text not null default '' check (char_length(resume) <= 400),
  traitee_sans_equipe boolean not null default false,
  relances smallint not null default 0,
  created_at timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  unique (commande_id)
);

create index if not exists restaurant_reclamations_gestionnaire_idx on public.restaurant_reclamations (gestionnaire_id, created_at desc);
create index if not exists restaurant_reclamations_conversation_idx on public.restaurant_reclamations (conversation_id, maj_le desc);
create index if not exists restaurant_reclamations_contact_idx on public.restaurant_reclamations (contact_id, etablissement_id, created_at desc);

alter table public.restaurant_reclamations enable row level security;
revoke all on public.restaurant_reclamations from anon, authenticated;
grant select on public.restaurant_reclamations to authenticated;
grant all on public.restaurant_reclamations to service_role;
drop policy if exists "restaurant_reclamations_lecture" on public.restaurant_reclamations;
create policy "restaurant_reclamations_lecture" on public.restaurant_reclamations
  for select to authenticated using (gestionnaire_id = auth.uid());

-- Résumé et geste affichés sur la carte de la commande (écran Commandes,
-- temps réel sur restaurant_commandes).
alter table public.restaurant_commandes
  add column if not exists reclamation_resume text check (reclamation_resume is null or char_length(reclamation_resume) <= 400),
  add column if not exists reclamation_geste text check (reclamation_geste is null or char_length(reclamation_geste) <= 200);

-- Type de notification : geste accordé par l'assistant.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur',
  'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee',
  'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee',
  'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande',
  'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur', 'caisse_erreur',
  'commande_caisse_attente', 'livraison_erreur', 'livraison_bascule', 'allergie_commande', 'reclamation_commande',
  'reclamation_geste'
]::text[]));
