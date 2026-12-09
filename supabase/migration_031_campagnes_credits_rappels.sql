-- ============================================================================
-- Migration 031 — Étape B : campagnes WhatsApp, messages automatiques
-- (rappels de rendez-vous) et crédits (version 1).
--
-- 1. parametres_compte.fuseau_horaire (Africa/Dakar par défaut, Europe/Paris).
-- 2. channel_accounts : limite d'envoi et note de qualité lues chez Twilio
--    (API Senders, properties.messaging_limit / quality_rating).
-- 3. Segments et campagnes : colonnes de suivi (pause, test, confirmation,
--    coût estimé), envois_campagne (réservation, erreurs, réponses, STOP).
-- 4. Crédits : credits_parametres (mode global, backoffice), tarifs_credits
--    (coûts paramétrables, backoffice), comptes_credits (solde),
--    mouvements_credits (registre) et fonction atomique
--    appliquer_mouvement_credits.
-- 5. Messages automatiques : messages_automatiques (déclencheur, délai,
--    modèle, condition), rendez_vous (miroir des rendez-vous de l'agenda) et
--    envois_automatiques (un rappel au plus par rendez-vous).
-- 6. couts_messages : nature « rappel », colonne pays.
-- 7. notifications : campagne_terminee, campagne_arretee, credits_faibles.
-- 8. Fonctions de service (statistiques, limite d'envoi utilisée) et job
--    pg_cron « akilai-campagnes » (chaque minute, seulement s'il y a du
--    travail).
--
-- Droits (règle 1 de CLAUDE.md) : le client lit ses lignes (SELECT +
-- policy) ; toutes les écritures passent par le serveur (service_role).
-- Tables du backoffice (credits_parametres, tarifs_credits) : RLS sans
-- policy, aucun droit pour anon/authenticated.
-- ============================================================================

-- 1. Fuseau horaire de l'entreprise ------------------------------------------
alter table public.parametres_compte
  add column if not exists fuseau_horaire text not null default 'Africa/Dakar'
    check (fuseau_horaire in ('Africa/Dakar', 'Europe/Paris'));
comment on column public.parametres_compte.fuseau_horaire is
  'Fuseau horaire de l''entreprise (programmation des campagnes et des rappels).';

-- 2. Limite d'envoi et qualité du numéro --------------------------------------
alter table public.channel_accounts
  add column if not exists limite_envoi integer check (limite_envoi is null or limite_envoi > 0),
  add column if not exists limite_envoi_texte text check (limite_envoi_texte is null or char_length(limite_envoi_texte) <= 60),
  add column if not exists qualite_numero text check (qualite_numero is null or qualite_numero in ('HIGH', 'MEDIUM', 'LOW', 'UNKNOWN')),
  add column if not exists qualite_lue_le timestamptz;
comment on column public.channel_accounts.limite_envoi is
  'Destinataires uniques hors fenêtre de 24 h par 24 h glissantes (limite Meta du portefeuille, lue via Twilio). Null : inconnue (250 retenu).';
grant select (limite_envoi, limite_envoi_texte, qualite_numero, qualite_lue_le) on public.channel_accounts to authenticated;

-- 3. Segments et campagnes ------------------------------------------------------
alter table public.segments_contacts
  add column if not exists nb_contacts integer,
  add column if not exists calcule_le timestamptz;

alter table public.campagnes drop constraint if exists campagnes_statut_check;
alter table public.campagnes add constraint campagnes_statut_check
  check (statut in ('brouillon', 'programmee', 'en_cours', 'en_pause', 'terminee', 'annulee', 'echec'));

alter table public.campagnes
  add column if not exists categorie text check (categorie is null or categorie in ('utilitaire', 'marketing', 'authentification')),
  add column if not exists fuseau_horaire text not null default 'Africa/Dakar',
  add column if not exists pause_raison text
    check (pause_raison is null or pause_raison in ('manuelle', 'modele_en_pause', 'qualite_numero', 'taux_echec', 'numero_hors_ligne', 'solde_insuffisant')),
  add column if not exists pause_detail text check (pause_detail is null or char_length(pause_detail) <= 300),
  add column if not exists pause_le timestamptz,
  add column if not exists test_envoye_le timestamptz,
  add column if not exists test_numero text,
  add column if not exists confirmee_le timestamptz,
  add column if not exists annulee_le timestamptz,
  add column if not exists qualite_depart text,
  add column if not exists credits_estimes numeric(14, 3),
  add column if not exists cout_estime numeric(12, 5),
  add column if not exists devise text,
  add column if not exists nb_desinscriptions integer not null default 0,
  add column if not exists cout_reel numeric(12, 5),
  add column if not exists dernier_lot_le timestamptz,
  add column if not exists verif_modele_le timestamptz,
  add column if not exists verif_qualite_le timestamptz,
  -- Début de la fenêtre du taux d'échec (lancement, puis chaque reprise).
  add column if not exists compteur_depuis timestamptz,
  -- Limite d'envoi de Meta atteinte : la campagne attend (sans pause).
  add column if not exists attente_limite_le timestamptz;

create index if not exists campagnes_a_traiter_idx on public.campagnes (statut, programmee_le)
  where statut in ('programmee', 'en_cours');

alter table public.envois_campagne drop constraint if exists envois_campagne_statut_check;
alter table public.envois_campagne add constraint envois_campagne_statut_check
  check (statut in ('en_attente', 'envoi', 'exclu', 'envoye', 'livre', 'lu', 'echec', 'repondu', 'annule'));
alter table public.envois_campagne drop constraint if exists envois_campagne_motif_exclusion_check;
alter table public.envois_campagne add constraint envois_campagne_motif_exclusion_check
  check (motif_exclusion is null or motif_exclusion in ('sans_accord', 'stop', 'sans_telephone', 'doublon'));

alter table public.envois_campagne
  add column if not exists telephone text,
  add column if not exists conversation_id uuid references public.conversations(id) on delete set null,
  add column if not exists valeurs jsonb not null default '{}'::jsonb,
  -- Exclusion découverte au moment de l'envoi (STOP ou accord retiré
  -- pendant la campagne).
  add column if not exists exclu_a_l_envoi boolean not null default false,
  add column if not exists code_erreur text,
  add column if not exists tentatives integer not null default 0,
  add column if not exists prochain_essai_le timestamptz,
  add column if not exists reserve_le timestamptz,
  add column if not exists livre_le timestamptz,
  add column if not exists lu_le timestamptz,
  add column if not exists repondu_le timestamptz,
  add column if not exists desinscrit_le timestamptz,
  add column if not exists credits numeric(14, 3);

create index if not exists envois_campagne_a_envoyer_idx on public.envois_campagne (campagne_id, prochain_essai_le)
  where statut = 'en_attente';
create index if not exists envois_campagne_contact_idx on public.envois_campagne (contact_id, envoye_le desc);

-- 4. Crédits ------------------------------------------------------------------
create table if not exists public.credits_parametres (
  id boolean primary key default true check (id),
  -- mesure : on calcule, affiche et enregistre les débits sans bloquer ;
  -- actif : refus propre avant l'action si le solde est insuffisant.
  mode text not null default 'mesure' check (mode in ('mesure', 'actif')),
  seuil_alerte_defaut numeric(14, 3) not null default 50 check (seuil_alerte_defaut >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profils(id) on delete set null
);
insert into public.credits_parametres (id) values (true) on conflict (id) do nothing;

create table if not exists public.tarifs_credits (
  id uuid primary key default gen_random_uuid(),
  -- message_modele aujourd'hui ; plus tard image_fal, prospection…
  action text not null check (action ~ '^[a-z0-9_]{1,60}$'),
  categorie text check (categorie is null or categorie ~ '^[a-z0-9_]{1,60}$'),
  -- Code pays ISO (SN, FR…) ou « * » pour les autres pays.
  pays text not null default '*' check (pays = '*' or pays ~ '^[A-Z]{2}$'),
  credits numeric(12, 3) not null check (credits >= 0),
  cout_fournisseur_estime numeric(12, 5) check (cout_fournisseur_estime is null or cout_fournisseur_estime >= 0),
  devise text not null default 'USD' check (devise ~ '^[A-Z]{3}$'),
  libelle text check (libelle is null or char_length(libelle) <= 120),
  actif boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profils(id) on delete set null
);
create unique index if not exists tarifs_credits_unique_idx on public.tarifs_credits (action, coalesce(categorie, ''), pays);

-- Valeurs de départ (modifiables dans le backoffice). Coût fournisseur =
-- grille Twilio (Meta + 0,005 USD de frais Twilio) au 1er octobre 2026.
insert into public.tarifs_credits (action, categorie, pays, credits, cout_fournisseur_estime, libelle) values
  ('message_modele', 'marketing', 'SN', 4, 0.0275, 'Modèle marketing vers le Sénégal'),
  ('message_modele', 'utilitaire', 'SN', 1, 0.009, 'Modèle utilitaire vers le Sénégal'),
  ('message_modele', 'authentification', 'SN', 1, 0.009, 'Modèle authentification vers le Sénégal'),
  ('message_modele', 'marketing', 'FR', 12, 0.0909, 'Modèle marketing vers la France'),
  ('message_modele', 'utilitaire', 'FR', 5, 0.035, 'Modèle utilitaire vers la France'),
  ('message_modele', 'authentification', 'FR', 5, 0.035, 'Modèle authentification vers la France'),
  ('message_modele', 'marketing', '*', 15, 0.12, 'Modèle marketing, autres pays'),
  ('message_modele', 'utilitaire', '*', 5, 0.04, 'Modèle utilitaire, autres pays'),
  ('message_modele', 'authentification', '*', 5, 0.04, 'Modèle authentification, autres pays')
on conflict do nothing;

create table if not exists public.comptes_credits (
  gestionnaire_id uuid primary key references public.profils(id) on delete cascade,
  solde numeric(14, 3) not null default 0,
  seuil_alerte numeric(14, 3) check (seuil_alerte is null or seuil_alerte >= 0),
  alerte_le timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.mouvements_credits (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  type text not null check (type in ('credit', 'debit', 'remboursement')),
  montant numeric(14, 3) not null check (montant > 0),
  solde_apres numeric(14, 3) not null,
  motif text not null check (char_length(motif) between 1 and 300),
  module text not null check (module in ('whatsapp_modele', 'campagne', 'rappel_rendez_vous', 'manuel', 'autre')),
  action text,
  reference_type text,
  reference_id uuid,
  cout_message_id uuid references public.couts_messages(id) on delete set null,
  mouvement_origine_id uuid references public.mouvements_credits(id) on delete set null,
  mode text not null check (mode in ('mesure', 'actif')),
  auteur_id uuid references public.profils(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists mouvements_credits_gestionnaire_idx on public.mouvements_credits (gestionnaire_id, created_at desc);
-- Un seul débit par action référencée, un seul remboursement par débit.
create unique index if not exists mouvements_credits_debit_unique_idx on public.mouvements_credits (reference_type, reference_id)
  where type = 'debit' and reference_id is not null;
create unique index if not exists mouvements_credits_remboursement_unique_idx on public.mouvements_credits (mouvement_origine_id)
  where type = 'remboursement';

alter table public.credits_parametres enable row level security;
alter table public.tarifs_credits enable row level security;
alter table public.comptes_credits enable row level security;
alter table public.mouvements_credits enable row level security;

revoke all on public.credits_parametres, public.tarifs_credits from anon, authenticated;
grant select, insert, update, delete on public.credits_parametres, public.tarifs_credits to service_role;

drop policy if exists "comptes_credits lecture du gestionnaire" on public.comptes_credits;
create policy "comptes_credits lecture du gestionnaire" on public.comptes_credits
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "mouvements_credits lecture du gestionnaire" on public.mouvements_credits;
create policy "mouvements_credits lecture du gestionnaire" on public.mouvements_credits
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
revoke all on public.comptes_credits, public.mouvements_credits from anon, authenticated;
grant select on public.comptes_credits to authenticated;
grant select (id, gestionnaire_id, type, montant, solde_apres, motif, module, action, reference_type, reference_id,
  cout_message_id, mouvement_origine_id, mode, created_at) on public.mouvements_credits to authenticated;
grant select, insert, update, delete on public.comptes_credits, public.mouvements_credits to service_role;

-- Mouvement atomique : verrouille le compte, refuse un débit au-delà du solde
-- si p_bloquer (mode actif), ignore un débit ou un remboursement déjà
-- enregistré (index uniques), puis met le solde à jour.
create or replace function public.appliquer_mouvement_credits(
  p_gestionnaire uuid,
  p_type text,
  p_montant numeric,
  p_motif text,
  p_module text,
  p_action text default null,
  p_reference_type text default null,
  p_reference_id uuid default null,
  p_cout_message_id uuid default null,
  p_origine uuid default null,
  p_auteur uuid default null,
  p_bloquer boolean default false,
  p_mode text default 'mesure'
)
returns table (mouvement_id uuid, solde numeric, refuse boolean, doublon boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_solde numeric;
  v_nouveau numeric;
  v_id uuid;
begin
  if p_type not in ('credit', 'debit', 'remboursement') or p_montant is null or p_montant <= 0 then
    raise exception 'Mouvement de crédits invalide';
  end if;

  insert into public.comptes_credits (gestionnaire_id) values (p_gestionnaire) on conflict (gestionnaire_id) do nothing;
  select c.solde into v_solde from public.comptes_credits c where c.gestionnaire_id = p_gestionnaire for update;

  if p_type = 'debit' and p_bloquer and v_solde < p_montant then
    return query select null::uuid, v_solde, true, false;
    return;
  end if;

  v_nouveau := v_solde + case when p_type = 'debit' then -p_montant else p_montant end;

  insert into public.mouvements_credits (
    gestionnaire_id, type, montant, solde_apres, motif, module, action, reference_type, reference_id,
    cout_message_id, mouvement_origine_id, mode, auteur_id
  ) values (
    p_gestionnaire, p_type, p_montant, v_nouveau, left(p_motif, 300), p_module, p_action, p_reference_type, p_reference_id,
    p_cout_message_id, p_origine, p_mode, p_auteur
  )
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    return query select null::uuid, v_solde, false, true;
    return;
  end if;

  update public.comptes_credits c set solde = v_nouveau, updated_at = now() where c.gestionnaire_id = p_gestionnaire;
  return query select v_id, v_nouveau, false, false;
end;
$$;
revoke execute on function public.appliquer_mouvement_credits(uuid, text, numeric, text, text, text, text, uuid, uuid, uuid, uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.appliquer_mouvement_credits(uuid, text, numeric, text, text, text, text, uuid, uuid, uuid, uuid, boolean, text)
  to service_role;

-- 5. Messages automatiques -----------------------------------------------------
create table if not exists public.messages_automatiques (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  type text not null check (type in ('rappel_rendez_vous')),
  declencheur text not null check (declencheur in ('rendez_vous_debut')),
  actif boolean not null default false,
  channel_account_id uuid references public.channel_accounts(id) on delete set null,
  modele_id uuid references public.modeles_whatsapp(id) on delete set null,
  -- { "mode": "veille", "heure": "18:00" } ou { "mode": "avant", "minutes": 120 }
  delai jsonb not null default '{"mode": "veille", "heure": "18:00"}'::jsonb check (jsonb_typeof(delai) = 'object'),
  -- Conditions supplémentaires (réservé : aucune pour le rappel).
  condition jsonb not null default '{}'::jsonb check (jsonb_typeof(condition) = 'object'),
  -- { "prenom": { "champ": "prenom", "defaut": "cher client" }, … }
  variables jsonb not null default '{}'::jsonb check (jsonb_typeof(variables) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (gestionnaire_id, type)
);

create table if not exists public.rendez_vous (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  fournisseur text not null default 'google_calendar' check (fournisseur in ('google_calendar')),
  evenement_id text not null check (char_length(evenement_id) <= 1024),
  titre text check (titre is null or char_length(titre) <= 300),
  debut timestamptz not null,
  fin timestamptz,
  statut text not null default 'prevu' check (statut in ('prevu', 'annule')),
  source text not null check (source in ('assistant', 'dashboard')),
  verifie_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (gestionnaire_id, fournisseur, evenement_id)
);
create index if not exists rendez_vous_debut_idx on public.rendez_vous (gestionnaire_id, debut) where statut = 'prevu';

create table if not exists public.envois_automatiques (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  message_automatique_id uuid not null references public.messages_automatiques(id) on delete cascade,
  rendez_vous_id uuid not null references public.rendez_vous(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  prevu_le timestamptz not null,
  -- Début du rendez-vous au moment de la planification : s'il change, le
  -- rappel est annulé et replanifié.
  debut_reference timestamptz not null,
  statut text not null default 'prevu' check (statut in ('prevu', 'envoi', 'envoye', 'annule', 'echec', 'ignore')),
  motif text check (motif is null or char_length(motif) <= 300),
  message_id uuid references public.messages(id) on delete set null,
  identifiant_fournisseur text unique,
  envoye_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Un seul rappel actif ou envoyé par rendez-vous et par message automatique.
create unique index if not exists envois_automatiques_unique_idx on public.envois_automatiques (message_automatique_id, rendez_vous_id)
  where statut in ('prevu', 'envoi', 'envoye');
create index if not exists envois_automatiques_dus_idx on public.envois_automatiques (prevu_le) where statut = 'prevu';
create index if not exists envois_automatiques_gestionnaire_idx on public.envois_automatiques (gestionnaire_id, created_at desc);

alter table public.messages_automatiques enable row level security;
alter table public.rendez_vous enable row level security;
alter table public.envois_automatiques enable row level security;

drop policy if exists "messages_automatiques lecture du gestionnaire" on public.messages_automatiques;
create policy "messages_automatiques lecture du gestionnaire" on public.messages_automatiques
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "rendez_vous lecture du gestionnaire" on public.rendez_vous;
create policy "rendez_vous lecture du gestionnaire" on public.rendez_vous
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "envois_automatiques lecture du gestionnaire" on public.envois_automatiques;
create policy "envois_automatiques lecture du gestionnaire" on public.envois_automatiques
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

revoke all on public.messages_automatiques, public.rendez_vous, public.envois_automatiques from anon, authenticated;
grant select on public.messages_automatiques, public.rendez_vous, public.envois_automatiques to authenticated;
grant select, insert, update, delete on public.messages_automatiques, public.rendez_vous, public.envois_automatiques to service_role;

-- 6. Registre des coûts ---------------------------------------------------------
alter table public.couts_messages drop constraint if exists couts_messages_nature_check;
alter table public.couts_messages add constraint couts_messages_nature_check
  check (nature in ('modele', 'notification_equipe', 'campagne', 'rappel'));
alter table public.couts_messages add column if not exists pays text check (pays is null or pays = '*' or pays ~ '^[A-Z]{2}$');
grant select (pays) on public.couts_messages to authenticated;
create index if not exists couts_messages_identifiant_idx on public.couts_messages (identifiant_fournisseur);

-- 7. Types de notifications ---------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte',
  'whatsapp_erreur', 'transfert_humain', 'alerte_numero', 'meta_a_reconnecter',
  'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles'
]));

-- 8. Fonctions de service --------------------------------------------------------

-- Statistiques d'une campagne (comptages par statut, motifs, codes d'erreur,
-- coût réel relevé chez Twilio).
create or replace function public.statistiques_campagne(p_campagne uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'cibles', count(*),
    'exclus', count(*) filter (where e.statut = 'exclu'),
    'en_attente', count(*) filter (where e.statut in ('en_attente', 'envoi')),
    'envoyes', count(*) filter (where e.statut in ('envoye', 'livre', 'lu', 'repondu')
                                   or (e.statut = 'echec' and e.identifiant_fournisseur is not null)),
    'livres', count(*) filter (where e.statut in ('livre', 'lu', 'repondu') or e.livre_le is not null),
    'lus', count(*) filter (where e.statut in ('lu', 'repondu') or e.lu_le is not null),
    'echecs', count(*) filter (where e.statut = 'echec'),
    'annules', count(*) filter (where e.statut = 'annule'),
    'reponses', count(*) filter (where e.repondu_le is not null),
    'desinscriptions', count(*) filter (where e.desinscrit_le is not null),
    'exclus_a_l_envoi', count(*) filter (where e.exclu_a_l_envoi),
    'motifs_exclusion', coalesce((
      select jsonb_object_agg(m.motif_exclusion, m.n) from (
        select x.motif_exclusion, count(*) n from public.envois_campagne x
         where x.campagne_id = p_campagne and x.statut = 'exclu' and x.motif_exclusion is not null
         group by x.motif_exclusion) m), '{}'::jsonb),
    'codes_erreur', coalesce((
      select jsonb_object_agg(c.code, c.n) from (
        select coalesce(x.code_erreur, 'inconnu') code, count(*) n from public.envois_campagne x
         where x.campagne_id = p_campagne and x.statut = 'echec'
         group by 1) c), '{}'::jsonb),
    'cout_reel', (
      select sum(coalesce(cm.montant, cm.montant_estime)) from public.couts_messages cm
       join public.envois_campagne x on x.identifiant_fournisseur = cm.identifiant_fournisseur
       where x.campagne_id = p_campagne),
    'cout_definitif', (
      select bool_and(cm.statut = 'definitif') from public.couts_messages cm
       join public.envois_campagne x on x.identifiant_fournisseur = cm.identifiant_fournisseur
       where x.campagne_id = p_campagne)
  )
  from public.envois_campagne e
  where e.campagne_id = p_campagne;
$$;
revoke execute on function public.statistiques_campagne(uuid) from public, anon, authenticated;
grant execute on function public.statistiques_campagne(uuid) to service_role;

-- Destinataires uniques ayant reçu un modèle des numéros WhatsApp d'un
-- gestionnaire depuis une date (approximation prudente de la limite Meta :
-- on compte tous les modèles, même dans une fenêtre ouverte).
create or replace function public.destinataires_modeles_depuis(p_gestionnaire uuid, p_depuis timestamptz)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct m.contact_id)::integer
    from public.messages m
   where m.gestionnaire_id = p_gestionnaire
     and m.canal = 'whatsapp'
     and m.direction = 'sortant'
     and m.created_at >= p_depuis
     and m.metadonnees ? 'modele'
     and coalesce(m.statut_livraison, '') <> 'echec';
$$;
revoke execute on function public.destinataires_modeles_depuis(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.destinataires_modeles_depuis(uuid, timestamptz) to service_role;

-- Y a-t-il des envois de campagne ou des rappels à traiter ?
create or replace function public.campagnes_a_traiter()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
           select 1 from public.campagnes c
            where (c.statut = 'programmee' and c.programmee_le <= now())
               or c.statut = 'en_cours'
         )
      or exists (
           select 1 from public.envois_automatiques e
            where e.statut = 'prevu' and e.prevu_le <= now()
         );
$$;
revoke execute on function public.campagnes_a_traiter() from public, anon, authenticated;

-- Job pg_cron : chaque minute, seulement s'il y a du travail.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-campagnes') then
    perform cron.unschedule('akilai-campagnes');
  end if;
end $$;

select cron.schedule(
  'akilai-campagnes',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://app.akilai.sn/api/whatsapp/campagnes',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || s.decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  )
  from vault.decrypted_secrets s
  where s.name = 'reprise_webhooks_secret'
    and public.campagnes_a_traiter();
  $job$
);
