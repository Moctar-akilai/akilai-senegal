-- ============================================================================
-- Migration 045 — Module Restaurant, étape R1-b : commande conversationnelle
-- et réception des commandes.
--
-- AkilAI prend et transmet les commandes : ce n'est pas une caisse (ni stock,
-- ni encaissement). Le paiement est noté (sur place, à la livraison, lien ou
-- numéro du restaurant) et confirmé à la main (« Payée ») ; les paiements
-- connectés (Stripe, Flutterwave, PayDunya) viendront en R1-c : seul le champ
-- est prévu (paiement_connecte), rien n'est branché.
--
-- 1. Réglages de commande par établissement : prise de commande par
--    l'assistant, modes (sur place, à emporter, livraison), préparation et
--    créneaux de retrait, délai d'acceptation, cadence par créneau de 15 min,
--    pause des commandes, livraison (zones, frais, minimum, livraison
--    offerte, livreurs ou prestataire), paiement, numéro WhatsApp des QR codes.
-- 2. restaurant_tables : tables (QR code par table).
-- 3. restaurant_paniers : panier en cours par conversation (serveur seul).
-- 4. restaurant_commandes : commandes transmises (lecture par le client,
--    temps réel pour l'écran de cuisine).
-- 5. restaurant_contenus_interactifs : cache des contenus Twilio (listes et
--    boutons WhatsApp) par compte Twilio (serveur seul).
-- 6. Numéro court de commande (RPC), tâche pg_cron « akilai-restaurant »
--    (refus automatique des commandes non acceptées, rappel et expiration des
--    paniers), types de notification, module de crédits « restaurant ».
--
-- Droits (règle 1 de CLAUDE.md) : le client lit ses tables et ses commandes
-- (SELECT + policy) ; paniers et contenus : aucun accès client ; toutes les
-- écritures passent par le serveur (service_role).
-- ============================================================================

-- 1. Réglages de commande -----------------------------------------------------
alter table public.restaurant_etablissements
  add column if not exists commandes_actives boolean not null default false,
  add column if not exists modes text[] not null default '{}'::text[],
  add column if not exists preparation_minutes integer not null default 20,
  add column if not exists intervalle_retrait_minutes integer not null default 15,
  add column if not exists delai_acceptation_minutes integer not null default 10,
  add column if not exists cadence_max_par_creneau integer,
  add column if not exists pause_jusqu_au timestamptz,
  -- { zones: [{ id, nom, type: rayon|quartiers|codes_postaux, rayon_km, valeurs[], frais }],
  --   minimum, seuil_gratuit, delai_minutes, expedition: livreurs|prestataire,
  --   livreurs: [{ id, nom, telephone, accord_le }], prestataire }
  add column if not exists livraison jsonb not null default '{}'::jsonb,
  -- { sur_place: bool, a_la_livraison: bool, lien_actif: bool, lien_texte: text }
  add column if not exists paiement jsonb not null default '{}'::jsonb,
  -- Paiement connecté (R1-c) : prévu, non branché.
  add column if not exists paiement_connecte text,
  -- Numéro WhatsApp des QR codes de table (et des commandes de ce numéro).
  add column if not exists channel_account_id uuid references public.channel_accounts(id) on delete set null,
  add column if not exists dernier_numero_commande integer not null default 0;

alter table public.restaurant_etablissements drop constraint if exists restaurant_etablissements_modes_check;
alter table public.restaurant_etablissements add constraint restaurant_etablissements_modes_check
  check (modes <@ array['sur_place', 'a_emporter', 'livraison']::text[]);
alter table public.restaurant_etablissements drop constraint if exists restaurant_etablissements_reglages_check;
alter table public.restaurant_etablissements add constraint restaurant_etablissements_reglages_check check (
  preparation_minutes between 0 and 240
  and intervalle_retrait_minutes in (15, 30, 60)
  and delai_acceptation_minutes between 2 and 60
  and (cadence_max_par_creneau is null or cadence_max_par_creneau between 1 and 200)
  and jsonb_typeof(livraison) = 'object'
  and jsonb_typeof(paiement) = 'object'
  and (paiement_connecte is null or paiement_connecte in ('stripe', 'flutterwave', 'paydunya'))
);

-- 2. Tables -------------------------------------------------------------------
create table if not exists public.restaurant_tables (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 30),
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists restaurant_tables_nom_idx on public.restaurant_tables (etablissement_id, lower(nom));
create index if not exists restaurant_tables_gestionnaire_idx on public.restaurant_tables (gestionnaire_id, etablissement_id, position);

-- 3. Paniers (un par conversation) -------------------------------------------
create table if not exists public.restaurant_paniers (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  statut text not null default 'actif' check (statut in ('actif', 'valide', 'expire')),
  -- [{ id, type: produit|formule, ref_id, nom, quantite, prix_unitaire, options: [{ groupe, nom, prix }], choix: [{ etape, produit_id, nom, supplement }], remarque }]
  articles jsonb not null default '[]'::jsonb check (jsonb_typeof(articles) = 'array'),
  mode text check (mode is null or mode in ('sur_place', 'a_emporter', 'livraison')),
  table_nom text check (table_nom is null or char_length(table_nom) <= 30),
  -- 'asap' ou date ISO du créneau choisi.
  creneau text check (creneau is null or char_length(creneau) <= 40),
  adresse jsonb,
  paiement text check (paiement is null or paiement in ('sur_place', 'livraison', 'lien')),
  nom_client text check (nom_client is null or char_length(nom_client) <= 80),
  remarque text check (remarque is null or char_length(remarque) <= 300),
  -- Vente additionnelle : une seule proposition par commande.
  vente_additionnelle text check (vente_additionnelle is null or char_length(vente_additionnelle) <= 300),
  -- Récapitulatif envoyé au client (empreinte du panier à ce moment-là).
  recap_empreinte text,
  recap_le timestamptz,
  derniere_activite_le timestamptz not null default now(),
  rappel_envoye_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists restaurant_paniers_conversation_actif_idx on public.restaurant_paniers (conversation_id) where statut = 'actif';
create index if not exists restaurant_paniers_activite_idx on public.restaurant_paniers (statut, derniere_activite_le);

-- 4. Commandes ----------------------------------------------------------------
create table if not exists public.restaurant_commandes (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  etablissement_id uuid not null references public.restaurant_etablissements(id) on delete cascade,
  numero integer not null check (numero between 1 and 999),
  conversation_id uuid references public.conversations(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  canal text not null,
  statut text not null default 'nouvelle'
    check (statut in ('nouvelle', 'acceptee', 'en_preparation', 'prete', 'en_livraison', 'terminee', 'refusee')),
  mode text not null check (mode in ('sur_place', 'a_emporter', 'livraison')),
  table_nom text,
  -- Créneau de retrait ou de livraison (null = dès que possible).
  creneau timestamptz,
  -- { texte, quartier, code_postal, latitude, longitude, lien_maps, zone }
  adresse jsonb,
  articles jsonb not null check (jsonb_typeof(articles) = 'array'),
  remarque text,
  nom_client text,
  telephone_client text,
  devise text not null check (devise in ('XOF', 'EUR')),
  sous_total numeric(12, 2) not null check (sous_total >= 0),
  frais_livraison numeric(12, 2) not null default 0 check (frais_livraison >= 0),
  total numeric(12, 2) not null check (total >= 0),
  paiement_mode text not null check (paiement_mode in ('sur_place', 'livraison', 'lien')),
  paiement_statut text not null default 'a_payer' check (paiement_statut in ('a_payer', 'payee')),
  temps_estime_minutes integer check (temps_estime_minutes is null or temps_estime_minutes between 0 and 600),
  pret_estime_le timestamptz,
  motif_refus text check (motif_refus is null or char_length(motif_refus) <= 300),
  refus_automatique boolean not null default false,
  acceptee_le timestamptz,
  en_preparation_le timestamptz,
  prete_le timestamptz,
  en_livraison_le timestamptz,
  terminee_le timestamptz,
  refusee_le timestamptz,
  payee_le timestamptz,
  course_commandee_le timestamptz,
  livreurs_prevenus_le timestamptz,
  -- Messages de suivi au client : { acceptee: { le, moyen: session|modele|aucun, erreur }, … }
  suivi_client jsonb not null default '{}'::jsonb check (jsonb_typeof(suivi_client) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists restaurant_commandes_gestionnaire_idx on public.restaurant_commandes (gestionnaire_id, etablissement_id, created_at desc);
create index if not exists restaurant_commandes_statut_idx on public.restaurant_commandes (statut, created_at);
create index if not exists restaurant_commandes_creneau_idx on public.restaurant_commandes (etablissement_id, creneau);

-- 5. Contenus interactifs Twilio (listes, boutons) ---------------------------
create table if not exists public.restaurant_contenus_interactifs (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  compte_cle text not null,
  empreinte text not null,
  content_sid text not null check (content_sid ~ '^HX[0-9a-f]{32}$'),
  created_at timestamptz not null default now()
);
create unique index if not exists restaurant_contenus_interactifs_idx on public.restaurant_contenus_interactifs (compte_cle, empreinte);

-- Droits ----------------------------------------------------------------------
alter table public.restaurant_tables enable row level security;
alter table public.restaurant_paniers enable row level security;
alter table public.restaurant_commandes enable row level security;
alter table public.restaurant_contenus_interactifs enable row level security;

revoke all on public.restaurant_tables, public.restaurant_paniers, public.restaurant_commandes, public.restaurant_contenus_interactifs from anon, authenticated;
grant select on public.restaurant_tables, public.restaurant_commandes to authenticated;
grant all on public.restaurant_tables, public.restaurant_paniers, public.restaurant_commandes, public.restaurant_contenus_interactifs to service_role;

drop policy if exists "restaurant_tables_lecture" on public.restaurant_tables;
create policy "restaurant_tables_lecture" on public.restaurant_tables
  for select to authenticated using (gestionnaire_id = (select auth.uid()));
drop policy if exists "restaurant_commandes_lecture" on public.restaurant_commandes;
create policy "restaurant_commandes_lecture" on public.restaurant_commandes
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

-- Temps réel de l'écran Commandes (filtré par la RLS).
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'restaurant_commandes') then
    alter publication supabase_realtime add table public.restaurant_commandes;
  end if;
end $$;

-- 6. Numéro court de commande (1 à 999, puis de nouveau 1) --------------------
create or replace function public.restaurant_numero_commande(p_etablissement uuid)
returns integer
language sql
security definer
set search_path = ''
as $$
  update public.restaurant_etablissements
     set dernier_numero_commande = (dernier_numero_commande % 999) + 1
   where id = p_etablissement
  returning dernier_numero_commande;
$$;
revoke execute on function public.restaurant_numero_commande(uuid) from public, anon, authenticated;
grant execute on function public.restaurant_numero_commande(uuid) to service_role;

-- Y a-t-il quelque chose à faire pour la tâche « akilai-restaurant » ?
-- Commande non acceptée dans le délai, panier inactif depuis 1 h (rappel)
-- ou 2 h (expiration).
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
              and c.created_at < now() - make_interval(mins => e.delai_acceptation_minutes)
         )
      or exists (
           select 1 from public.restaurant_paniers p
            where p.statut = 'actif'
              and (p.derniere_activite_le < now() - interval '2 hours'
                   or (p.rappel_envoye_le is null and p.derniere_activite_le < now() - interval '1 hour'
                       and jsonb_array_length(p.articles) > 0))
         );
$$;
revoke execute on function public.restaurant_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_a_traiter() to service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-restaurant') then
    perform cron.unschedule('akilai-restaurant');
  end if;
  perform cron.schedule(
    'akilai-restaurant',
    '* * * * *',
    $job$
  select net.http_post(
    url := 'https://app.akilai.sn/api/restaurant/taches',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || s.decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  )
  from vault.decrypted_secrets s
  where s.name = 'reprise_webhooks_secret'
    and public.restaurant_a_traiter();
  $job$
  );
end $$;

-- Notifications et crédits ----------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur',
  'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee',
  'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee',
  'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande',
  'nouvelle_commande', 'commande_refusee_auto'
]::text[]));

alter table public.mouvements_credits drop constraint if exists mouvements_credits_module_check;
alter table public.mouvements_credits add constraint mouvements_credits_module_check
  check (module = any (array['whatsapp_modele', 'campagne', 'rappel_rendez_vous', 'manuel', 'autre', 'ia', 'restaurant']::text[]));
