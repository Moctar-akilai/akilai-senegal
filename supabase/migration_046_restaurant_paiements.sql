-- ============================================================================
-- Migration 046 — Module Restaurant, R1-c : paiement en ligne avec les comptes
-- du restaurant (Stripe, Flutterwave, PayDunya) et statistiques.
--
-- Principe : l'argent ne transite jamais par AkilAI. Chaque établissement
-- connecte SON compte de paiement ; ses clés sont chiffrées côté serveur
-- (AES-256-GCM, ENCRYPTION_KEY) et ne sont jamais lisibles par le client.
--
--  * restaurant_comptes_paiement : un compte par établissement, serveur
--    seulement (RLS activée, aucun GRANT à anon/authenticated) ;
--  * restaurant_paiements : un lien de paiement par commande (lecture de ses
--    lignes par le client) ;
--  * restaurant_commandes : statuts « attente_paiement » (paiement obligatoire
--    avant la cuisine) et « annulee », paiement « en_ligne », « a_rembourser »
--    et « remboursee », moyen et référence du paiement, arrivée en cuisine,
--    vente additionnelle et intervention humaine (statistiques) ;
--  * restaurant_paniers.paiement accepte « en_ligne », vente_detail ;
--  * restaurant_a_traiter() tient compte des paiements en attente
--    (vérification régulière, rappel, expiration).
-- ============================================================================

-- --- Comptes de paiement (serveur seulement) ---------------------------------
create table if not exists public.restaurant_comptes_paiement (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  fournisseur text not null check (fournisseur in ('stripe', 'flutterwave', 'paydunya')),
  mode_test boolean not null default false,
  cles_chiffrees text not null,
  cle_apercu text,
  notification text not null default 'verification' check (notification in ('webhook', 'verification', 'signature')),
  webhook_id text,
  compte_nom text,
  statut text not null default 'connecte' check (statut in ('connecte', 'erreur')),
  derniere_erreur text check (derniere_erreur is null or char_length(derniere_erreur) <= 300),
  verifie_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (etablissement_id)
);
create index if not exists restaurant_comptes_paiement_gestionnaire on public.restaurant_comptes_paiement (gestionnaire_id);

-- --- Paiements (un lien par commande) -----------------------------------------
create table if not exists public.restaurant_paiements (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  commande_id uuid not null references public.restaurant_commandes(id) on delete cascade,
  compte_id uuid references public.restaurant_comptes_paiement(id) on delete set null,
  fournisseur text not null check (fournisseur in ('stripe', 'flutterwave', 'paydunya')),
  mode_test boolean not null default false,
  obligatoire boolean not null default false,
  montant numeric(12, 2) not null check (montant > 0),
  devise text not null check (devise in ('XOF', 'EUR')),
  statut text not null default 'en_attente' check (statut in ('en_attente', 'payee', 'expiree', 'annulee', 'echouee')),
  reference_externe text not null,
  url text not null,
  moyen text,
  reference_paiement text,
  lien_tableau text,
  expire_le timestamptz not null,
  rappel_envoye_le timestamptz,
  payee_le timestamptz,
  derniere_verification_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (fournisseur, reference_externe)
);
create index if not exists restaurant_paiements_commande on public.restaurant_paiements (commande_id);
create index if not exists restaurant_paiements_attente on public.restaurant_paiements (expire_le) where statut = 'en_attente';
create index if not exists restaurant_paiements_gestionnaire on public.restaurant_paiements (gestionnaire_id, created_at desc);

-- --- Commandes ------------------------------------------------------------------
alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_statut_check;
alter table public.restaurant_commandes add constraint restaurant_commandes_statut_check
  check (statut in ('attente_paiement', 'nouvelle', 'acceptee', 'en_preparation', 'prete', 'en_livraison', 'terminee', 'refusee', 'annulee'));
alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_paiement_mode_check;
alter table public.restaurant_commandes add constraint restaurant_commandes_paiement_mode_check
  check (paiement_mode in ('sur_place', 'livraison', 'lien', 'en_ligne'));
alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_paiement_statut_check;
alter table public.restaurant_commandes add constraint restaurant_commandes_paiement_statut_check
  check (paiement_statut in ('a_payer', 'payee', 'a_rembourser', 'remboursee'));

alter table public.restaurant_commandes
  add column if not exists paiement_fournisseur text check (paiement_fournisseur is null or paiement_fournisseur in ('stripe', 'flutterwave', 'paydunya')),
  add column if not exists paiement_moyen text check (paiement_moyen is null or char_length(paiement_moyen) <= 60),
  add column if not exists paiement_reference text check (paiement_reference is null or char_length(paiement_reference) <= 120),
  add column if not exists paiement_lien_tableau text check (paiement_lien_tableau is null or char_length(paiement_lien_tableau) <= 300),
  add column if not exists paiement_mode_test boolean not null default false,
  add column if not exists rembourse_le timestamptz,
  add column if not exists annulee_le timestamptz,
  add column if not exists motif_annulation text check (motif_annulation is null or char_length(motif_annulation) <= 300),
  add column if not exists recue_le timestamptz,
  add column if not exists vente_additionnelle jsonb,
  add column if not exists intervention_humaine boolean;

-- Commandes déjà reçues avant R1-c : arrivées en cuisine à leur création.
update public.restaurant_commandes set recue_le = created_at where recue_le is null;

create index if not exists restaurant_commandes_periode on public.restaurant_commandes (gestionnaire_id, created_at);

-- --- Paniers ----------------------------------------------------------------------
alter table public.restaurant_paniers drop constraint if exists restaurant_paniers_paiement_check;
alter table public.restaurant_paniers add constraint restaurant_paniers_paiement_check
  check (paiement is null or paiement in ('sur_place', 'livraison', 'lien', 'en_ligne'));
alter table public.restaurant_paniers add column if not exists vente_detail jsonb;

-- --- Notifications ----------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur',
  'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee',
  'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee',
  'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande',
  'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur'
));

-- --- Droits -------------------------------------------------------------------------
alter table public.restaurant_comptes_paiement enable row level security;
alter table public.restaurant_paiements enable row level security;
revoke all on public.restaurant_comptes_paiement, public.restaurant_paiements from anon, authenticated;
grant select on public.restaurant_paiements to authenticated;
grant all on public.restaurant_comptes_paiement, public.restaurant_paiements to service_role;

drop policy if exists "restaurant_paiements_lecture" on public.restaurant_paiements;
create policy "restaurant_paiements_lecture" on public.restaurant_paiements
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
-- restaurant_comptes_paiement : aucune policy client (clés chiffrées).

-- --- Tâches automatiques ----------------------------------------------------------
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
         )
      or exists (
           select 1 from public.restaurant_paniers p
            where p.statut = 'actif'
              and (p.derniere_activite_le < now() - interval '2 hours'
                   or (p.rappel_envoye_le is null and p.derniere_activite_le < now() - interval '1 hour'
                       and jsonb_array_length(p.articles) > 0))
         )
      or exists (select 1 from public.restaurant_paiements r where r.statut = 'en_attente');
$$;
revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;
