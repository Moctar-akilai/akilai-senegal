-- ============================================================================
-- Migration 079 : factures d'abonnement, relances et restriction progressive
-- (facturation, étapes 3 à 5)
-- ----------------------------------------------------------------------------
-- Le 1er du mois, une facture par compte : abonnement du mois + commandes
-- facturables du mois écoulé (formule Restaurant). Numérotation continue
-- AK-AAAA-000123 attribuée par la base à l'émission ; une facture émise ne
-- change plus (avoir en cas d'erreur). Tant que les mentions légales et la
-- TVA ne sont pas remplies (ou que la facturation du compte n'est pas
-- activée), la facture reste un brouillon non numéroté, visible seulement
-- dans le backoffice.
-- Relances et restriction : désactivées par défaut (pas encore de paiement en
-- ligne), activables dans le backoffice.
-- ============================================================================

-- 1. Réglages globaux ----------------------------------------------------------
create table if not exists public.parametres_abonnements (
  id boolean primary key default true check (id),
  generation_auto boolean not null default true,
  relances_actives boolean not null default false,
  delai_paiement_jours integer not null default 0 check (delai_paiement_jours between 0 and 60),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profils(id) on delete set null
);
insert into public.parametres_abonnements (id) values (true) on conflict (id) do nothing;
alter table public.parametres_abonnements enable row level security;
revoke all on public.parametres_abonnements from anon, authenticated;
grant all on public.parametres_abonnements to service_role;

-- 2. Compte : facturation active, adresse de facturation, niveau de restriction
alter table public.parametres_compte
  add column if not exists facturation_active boolean not null default false,
  add column if not exists adresse_facturation text check (adresse_facturation is null or char_length(adresse_facturation) <= 300),
  add column if not exists restriction_abonnement text not null default 'aucune'
    check (restriction_abonnement in ('aucune', 'bandeau', 'publications', 'commandes'));

create or replace function public.parametres_compte_facturation_protegee()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated')
     and (new.plan is distinct from old.plan
          or new.devise_facturation is distinct from old.devise_facturation
          or new.type_client_facturation is distinct from old.type_client_facturation
          or new.numero_tva is distinct from old.numero_tva
          or new.facturation_active is distinct from old.facturation_active
          or new.adresse_facturation is distinct from old.adresse_facturation
          or new.restriction_abonnement is distinct from old.restriction_abonnement) then
    raise exception 'Modification réservée à AkilAI.';
  end if;
  return new;
end;
$$;

-- 3. Factures et avoirs ------------------------------------------------------
create table if not exists public.factures_abonnement (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete restrict,
  type text not null default 'facture' check (type in ('facture', 'avoir')),
  -- Premier jour du mois facturé pour l'abonnement (les commandes sont
  -- celles du mois précédent).
  periode date not null check (extract(day from periode) = 1),
  statut text not null default 'brouillon' check (statut in ('brouillon', 'emise', 'payee', 'annulee')),
  numero text unique,
  facture_origine_id uuid references public.factures_abonnement(id) on delete restrict,
  avoir_id uuid references public.factures_abonnement(id) on delete set null,
  motif_avoir text check (motif_avoir is null or char_length(motif_avoir) <= 500),
  devise text not null check (devise in ('XOF', 'EUR')),
  offre_code text,
  lignes jsonb not null default '[]'::jsonb,
  total_ht numeric(14, 2) not null default 0,
  montant_tva numeric(14, 2) not null default 0,
  total_ttc numeric(14, 2) not null default 0,
  regle_tva jsonb,
  emetteur jsonb,
  client jsonb,
  -- Raisons pour lesquelles la facture reste un brouillon.
  motifs_brouillon text[] not null default '{}'::text[],
  calcule_le timestamptz not null default now(),
  emise_le timestamptz,
  echeance_le timestamptz,
  payee_le timestamptz,
  pdf_chemin text,
  -- Relances envoyées : { "j0": "…", "j3": "…", … } ; alerte admin 3 jours
  -- avant la suspension ; « Suspendre la suspension ».
  relances jsonb not null default '{}'::jsonb,
  alerte_suspension_le timestamptz,
  suspension_suspendue_le timestamptz,
  suspension_suspendue_par uuid references public.profils(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint factures_abonnement_numero_si_emise check ((statut = 'brouillon') = (numero is null)),
  constraint factures_abonnement_avoir_origine check ((type = 'avoir') = (facture_origine_id is not null))
);

-- Une seule facture en cours (non annulée) par compte et par mois.
create unique index if not exists factures_abonnement_periode_idx
  on public.factures_abonnement (gestionnaire_id, periode)
  where type = 'facture' and statut <> 'annulee';
create index if not exists factures_abonnement_suivi_idx on public.factures_abonnement (statut, echeance_le);

alter table public.factures_abonnement enable row level security;
revoke all on public.factures_abonnement from anon, authenticated;
grant all on public.factures_abonnement to service_role;
-- Le client lit ses factures émises (jamais les brouillons).
grant select on public.factures_abonnement to authenticated;
drop policy if exists factures_abonnement_lecture on public.factures_abonnement;
create policy factures_abonnement_lecture on public.factures_abonnement
  for select to authenticated
  using (gestionnaire_id = auth.uid() and statut <> 'brouillon');

-- Une facture émise est définitive : contenu, numéro et montants figés ;
-- seuls le paiement, l'annulation par avoir, le PDF, les relances et la
-- suspension changent. Jamais supprimée.
create or replace function public.factures_abonnement_definitives()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.numero is not null then
      raise exception 'Une facture émise ne peut pas être supprimée : faites un avoir.';
    end if;
    return old;
  end if;
  if old.numero is not null and (
       new.numero is distinct from old.numero or new.type is distinct from old.type or new.periode is distinct from old.periode
       or new.gestionnaire_id is distinct from old.gestionnaire_id or new.devise is distinct from old.devise
       or new.lignes is distinct from old.lignes or new.total_ht is distinct from old.total_ht
       or new.montant_tva is distinct from old.montant_tva or new.total_ttc is distinct from old.total_ttc
       or new.regle_tva is distinct from old.regle_tva or new.emetteur is distinct from old.emetteur
       or new.client is distinct from old.client or new.emise_le is distinct from old.emise_le
       or new.echeance_le is distinct from old.echeance_le or new.facture_origine_id is distinct from old.facture_origine_id
       or new.offre_code is distinct from old.offre_code
       or (old.pdf_chemin is not null and new.pdf_chemin is distinct from old.pdf_chemin)
       or new.statut = 'brouillon') then
    raise exception 'Une facture émise est définitive : faites un avoir.';
  end if;
  if old.statut = 'annulee' and new.statut <> 'annulee' then
    raise exception 'Une facture annulée par un avoir ne peut pas être rétablie.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists factures_abonnement_definitives on public.factures_abonnement;
create trigger factures_abonnement_definitives
  before update or delete on public.factures_abonnement
  for each row execute function public.factures_abonnement_definitives();

-- 4. Numérotation continue ---------------------------------------------------
create table if not exists public.compteurs_factures (
  annee integer primary key,
  dernier integer not null default 0
);
alter table public.compteurs_factures enable row level security;
revoke all on public.compteurs_factures from anon, authenticated;
grant all on public.compteurs_factures to service_role;

-- Émet un brouillon : numéro suivant de l'année (heure de Dakar, siège de
-- l'émetteur), statut « emise », date d'émission et d'échéance. Atomique :
-- aucun trou ni doublon. Renvoie le numéro (null si ce n'était plus un
-- brouillon).
create or replace function public.emettre_facture_abonnement(p_facture uuid, p_delai_jours integer)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_annee integer := extract(year from (now() at time zone 'Africa/Dakar'))::integer;
  v_n integer;
  v_numero text;
begin
  perform 1 from public.factures_abonnement where id = p_facture and statut = 'brouillon' for update;
  if not found then
    return null;
  end if;
  insert into public.compteurs_factures (annee, dernier) values (v_annee, 1)
  on conflict (annee) do update set dernier = public.compteurs_factures.dernier + 1
  returning dernier into v_n;
  v_numero := 'AK-' || v_annee || '-' || lpad(v_n::text, 6, '0');
  update public.factures_abonnement
     set numero = v_numero,
         statut = 'emise',
         emise_le = now(),
         echeance_le = now() + make_interval(days => greatest(0, coalesce(p_delai_jours, 0))),
         motifs_brouillon = '{}'::text[]
   where id = p_facture;
  return v_numero;
end;
$$;
revoke execute on function public.emettre_facture_abonnement(uuid, integer) from public, anon, authenticated;
grant execute on function public.emettre_facture_abonnement(uuid, integer) to service_role;

-- 5. Commandes facturées -----------------------------------------------------
-- Une commande n'est facturée qu'une fois (clé primaire). Un avoir libère les
-- commandes de la facture annulée.
create table if not exists public.commandes_facturees (
  commande_id uuid primary key references public.restaurant_commandes(id) on delete cascade,
  facture_id uuid not null references public.factures_abonnement(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists commandes_facturees_facture_idx on public.commandes_facturees (facture_id);
alter table public.commandes_facturees enable row level security;
revoke all on public.commandes_facturees from anon, authenticated;
grant all on public.commandes_facturees to service_role;

-- Commandes facturables d'un compte sur une période : acceptées (ou payées en
-- ligne) dans la période, jamais refusées, annulées ni remboursées, pas déjà
-- facturées. Commandes HubRise, caisse et QR de table comprises.
create or replace function public.commandes_facturables(p_gestionnaire uuid, p_debut timestamptz, p_fin timestamptz)
returns table (commande_id uuid, etablissement_id uuid, compte_le timestamptz)
language sql
stable
security definer
set search_path to ''
as $$
  select c.id, c.etablissement_id, least(c.acceptee_le, c.payee_le) as compte_le
    from public.restaurant_commandes c
   where c.gestionnaire_id = p_gestionnaire
     and c.statut not in ('refusee', 'annulee', 'attente_paiement')
     and c.rembourse_le is null
     and coalesce(c.paiement_statut, '') not in ('remboursee', 'a_rembourser')
     and coalesce(c.acceptee_le, c.payee_le) is not null
     and least(c.acceptee_le, c.payee_le) >= p_debut
     and least(c.acceptee_le, c.payee_le) < p_fin
     and not exists (select 1 from public.commandes_facturees f where f.commande_id = c.id);
$$;
revoke execute on function public.commandes_facturables(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.commandes_facturables(uuid, timestamptz, timestamptz) to service_role;

-- Fige les commandes facturables d'une facture qu'on vient d'émettre.
create or replace function public.figer_commandes_facturees(p_facture uuid, p_debut timestamptz, p_fin timestamptz)
returns table (etablissement_id uuid, nombre bigint)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_g uuid;
begin
  select gestionnaire_id into v_g from public.factures_abonnement where id = p_facture;
  if v_g is null then
    return;
  end if;
  insert into public.commandes_facturees (commande_id, facture_id)
  select f.commande_id, p_facture from public.commandes_facturables(v_g, p_debut, p_fin) f
  on conflict (commande_id) do nothing;
  return query
    select c.etablissement_id, count(*)::bigint
      from public.commandes_facturees cf
      join public.restaurant_commandes c on c.id = cf.commande_id
     where cf.facture_id = p_facture
     group by c.etablissement_id;
end;
$$;
revoke execute on function public.figer_commandes_facturees(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.figer_commandes_facturees(uuid, timestamptz, timestamptz) to service_role;

-- Comptes à facturer : clients (ni admin, ni compte de test, ni compte
-- d'examen).
create or replace function public.comptes_a_facturer()
returns table (gestionnaire_id uuid)
language sql
stable
security definer
set search_path to ''
as $$
  select pc.gestionnaire_id
    from public.parametres_compte pc
    join public.profils p on p.id = pc.gestionnaire_id
    join auth.users u on u.id = pc.gestionnaire_id
   where not p.est_admin
     and not coalesce(p.compte_test, false)
     and not (coalesce(u.raw_app_meta_data, '{}'::jsonb) ? 'parcours_examen')
     and coalesce((u.raw_app_meta_data ->> 'compte_examen')::boolean, false) = false;
$$;
revoke execute on function public.comptes_a_facturer() from public, anon, authenticated;
grant execute on function public.comptes_a_facturer() to service_role;

-- 6. Notifications -----------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee', 'whatsapp_connecte', 'whatsapp_erreur',
  'transfert_humain', 'alerte_numero', 'meta_a_reconnecter', 'modele_approuve', 'modele_refuse', 'modele_en_pause',
  'campagne_terminee', 'campagne_arretee', 'credits_faibles', 'publication_a_valider', 'publication_validee',
  'publication_refusee', 'publication_echec', 'publication_a_confirmer', 'publication_publiee',
  'compte_publication_a_reconnecter', 'google_agenda_deconnecte', 'nouvelle_demande', 'nouvelle_commande',
  'commande_refusee_auto', 'commande_a_rembourser', 'paiement_compte_erreur', 'caisse_erreur', 'commande_caisse_attente',
  'livraison_erreur', 'livraison_bascule', 'allergie_commande', 'reclamation_commande', 'reclamation_geste',
  'reclamation_a_valider', 'paiement_lien_erreur', 'commande_modifiee', 'modele_metier_propose', 'whatsapp_a_reconnecter',
  'demande_changement_secteur', 'commande_a_accepter', 'transfert_relance',
  'facture_disponible', 'facture_relance', 'abonnement_restriction', 'abonnement_suspension_imminente'
]::text[]));

-- 7. Tâche horaire « akilai-abonnements » (même secret que la reprise) -------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-abonnements') then
    perform cron.unschedule('akilai-abonnements');
  end if;
  perform cron.schedule('akilai-abonnements', '7 * * * *', $cmd$
  select net.http_post(
    url := 'https://app.akilai.sn/api/abonnements/taches',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || s.decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  )
  from vault.decrypted_secrets s
  where s.name = 'reprise_webhooks_secret';
  $cmd$);
end;
$$;
