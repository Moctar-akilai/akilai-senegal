-- ============================================================================
-- Migration 081 : établissement de démonstration (AkilAI Burger)
-- ----------------------------------------------------------------------------
-- Le site vitrine invite ses visiteurs à commander sur WhatsApp auprès du
-- restaurant de démonstration : la commande va au bout sans personne
-- (acceptation automatique, étapes simulées, paiement simulé). Pour tous les
-- autres établissements, rien ne change : le restaurant accepte ou refuse.
--
-- 1. restaurant_etablissements.demonstration (faux par défaut), modifiable par
--    le backoffice seulement (service_role) ; ton forcé au vouvoiement tant
--    que le réglage est actif (ton d'avant gardé et rendu à la désactivation).
-- 2. restaurant_commandes.demonstration (copié à la création) : exclu de la
--    facturation, du coût par commande et des statistiques.
-- 3. Paiement simulé : fournisseur « demo » (aucun appel à Stripe).
-- 4. Limites : demo_reglages (une ligne) et demo_compteurs (par jour et par
--    numéro), RPC atomiques demo_compter_message / demo_compter_commande.
-- 5. Purge à 7 jours : demo_purges (journal) ; la suppression elle-même est
--    faite par le serveur (fichiers par l'API Storage), à blanc tant que
--    demo_reglages.purge_active est faux ; tâche quotidienne.
-- 6. commandes_facturables, figer_consommation_commandes et
--    restaurant_a_traiter() tiennent compte de la démonstration.
-- ============================================================================

-- 1. Réglage de l'établissement -----------------------------------------------
alter table public.restaurant_etablissements
  add column if not exists demonstration boolean not null default false;

create or replace function public.restaurant_etablissements_demonstration_protegee()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  exp jsonb;
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') then
    if tg_op = 'INSERT' and new.demonstration then
      raise exception 'Réglage réservé au backoffice' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and new.demonstration is distinct from old.demonstration then
      raise exception 'Réglage réservé au backoffice' using errcode = '42501';
    end if;
  end if;
  exp := coalesce(new.experience, '{}'::jsonb);
  if new.demonstration then
    -- Visiteurs = prospects : vouvoiement, quel que soit le réglage du ton.
    if tg_op = 'INSERT' or not coalesce(old.demonstration, false) then
      exp := exp || jsonb_build_object('ton_avant_demo', coalesce(exp ->> 'ton', 'tutoiement'));
    end if;
    new.experience := exp || jsonb_build_object('ton', 'vouvoiement');
  elsif tg_op = 'UPDATE' and old.demonstration and exp ? 'ton_avant_demo' then
    new.experience := (exp - 'ton_avant_demo') || jsonb_build_object('ton', exp ->> 'ton_avant_demo');
  end if;
  return new;
end;
$$;

drop trigger if exists restaurant_etablissements_demonstration_protegee on public.restaurant_etablissements;
create trigger restaurant_etablissements_demonstration_protegee
  before insert or update on public.restaurant_etablissements
  for each row execute function public.restaurant_etablissements_demonstration_protegee();

-- 2. Commandes de démonstration ------------------------------------------------
alter table public.restaurant_commandes
  add column if not exists demonstration boolean not null default false;
create index if not exists restaurant_commandes_demonstration_idx
  on public.restaurant_commandes (created_at) where demonstration;

-- 3. Paiement simulé -----------------------------------------------------------
alter table public.restaurant_paiements drop constraint if exists restaurant_paiements_fournisseur_check;
alter table public.restaurant_paiements add constraint restaurant_paiements_fournisseur_check
  check (fournisseur = any (array['stripe', 'flutterwave', 'paydunya', 'demo']::text[]));
alter table public.restaurant_commandes drop constraint if exists restaurant_commandes_paiement_fournisseur_check;
alter table public.restaurant_commandes add constraint restaurant_commandes_paiement_fournisseur_check
  check (paiement_fournisseur is null or paiement_fournisseur = any (array['stripe', 'flutterwave', 'paydunya', 'demo']::text[]));

-- 4. Limites de la démonstration (backoffice seulement) ------------------------
create table if not exists public.demo_reglages (
  id boolean primary key default true check (id),
  commandes_par_numero integer not null default 3 check (commandes_par_numero between 1 and 50),
  messages_par_numero integer not null default 60 check (messages_par_numero between 5 and 1000),
  -- Plafond global par jour (heure de Paris) : messages reçus de tous les
  -- visiteurs et commandes de démonstration.
  messages_par_jour integer not null default 1000 check (messages_par_jour between 50 and 100000),
  commandes_par_jour integer not null default 60 check (commandes_par_jour between 5 and 10000),
  -- Conservation des données des visiteurs, puis suppression automatique.
  conservation_jours integer not null default 7 check (conservation_jours between 1 and 90),
  -- Faux : la tâche quotidienne fait une exécution à blanc seulement.
  purge_active boolean not null default false,
  alerte_80_le date,
  alerte_100_le date,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profils(id) on delete set null
);
insert into public.demo_reglages (id) values (true) on conflict (id) do nothing;

create table if not exists public.demo_compteurs (
  jour date not null,
  telephone text not null,
  messages integer not null default 0,
  commandes integer not null default 0,
  limite_annoncee_le timestamptz,
  primary key (jour, telephone)
);

create table if not exists public.demo_purges (
  id uuid primary key default gen_random_uuid(),
  a_blanc boolean not null,
  avant timestamptz not null,
  bilan jsonb not null default '{}'::jsonb,
  erreur text,
  created_at timestamptz not null default now()
);

alter table public.demo_reglages enable row level security;
alter table public.demo_compteurs enable row level security;
alter table public.demo_purges enable row level security;
revoke all on public.demo_reglages, public.demo_compteurs, public.demo_purges from anon, authenticated;
grant select, insert, update, delete on public.demo_reglages, public.demo_compteurs, public.demo_purges to service_role;

-- Compte un message reçu d'un visiteur ; renvoie les compteurs du jour.
create or replace function public.demo_compter_message(p_jour date, p_telephone text)
returns table (messages integer, commandes integer, limite_annoncee_le timestamptz, messages_jour integer, commandes_jour integer)
language plpgsql
security definer
set search_path to ''
as $$
begin
  insert into public.demo_compteurs as d (jour, telephone, messages)
  values (p_jour, p_telephone, 1)
  on conflict (jour, telephone) do update set messages = d.messages + 1;
  return query
    select d.messages, d.commandes, d.limite_annoncee_le,
           (select coalesce(sum(x.messages), 0)::integer from public.demo_compteurs x where x.jour = p_jour),
           (select coalesce(sum(x.commandes), 0)::integer from public.demo_compteurs x where x.jour = p_jour)
      from public.demo_compteurs d
     where d.jour = p_jour and d.telephone = p_telephone;
end;
$$;

create or replace function public.demo_compter_commande(p_jour date, p_telephone text)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  n integer;
begin
  insert into public.demo_compteurs as d (jour, telephone, commandes)
  values (p_jour, p_telephone, 1)
  on conflict (jour, telephone) do update set commandes = d.commandes + 1
  returning d.commandes into n;
  return n;
end;
$$;

revoke execute on function public.demo_compter_message(date, text) from public, anon, authenticated;
revoke execute on function public.demo_compter_commande(date, text) from public, anon, authenticated;
grant execute on function public.demo_compter_message(date, text) to service_role;
grant execute on function public.demo_compter_commande(date, text) to service_role;

-- 5. Notification « plafond de la démonstration » ------------------------------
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
  'facture_disponible', 'facture_relance', 'abonnement_restriction', 'abonnement_suspension_imminente',
  'demo_plafond'
]::text[]));

-- 6. Facturation, coût par commande, tâche Restaurant --------------------------
create or replace function public.commandes_facturables(p_gestionnaire uuid, p_debut timestamp with time zone, p_fin timestamp with time zone)
returns table(commande_id uuid, etablissement_id uuid, compte_le timestamp with time zone)
language sql
stable security definer
set search_path to ''
as $function$
  select c.id, c.etablissement_id, least(c.acceptee_le, c.payee_le) as compte_le
    from public.restaurant_commandes c
   where c.gestionnaire_id = p_gestionnaire
     and not c.demonstration
     and c.statut not in ('refusee', 'annulee', 'attente_paiement')
     and c.rembourse_le is null
     and coalesce(c.paiement_statut, '') not in ('remboursee', 'a_rembourser')
     and coalesce(c.acceptee_le, c.payee_le) is not null
     and least(c.acceptee_le, c.payee_le) >= p_debut
     and least(c.acceptee_le, c.payee_le) < p_fin
     and not exists (select 1 from public.commandes_facturees f where f.commande_id = c.id);
$function$;
revoke execute on function public.commandes_facturables(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.commandes_facturables(uuid, timestamptz, timestamptz) to service_role;

create or replace function public.figer_consommation_commandes()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  n integer;
begin
  with a as (
    select id from public.restaurant_commandes
     where consommation is null
       and not demonstration
       and conversation_id is not null
       and created_at < now() - interval '6 hours'
       and created_at > now() - interval '60 days'
     order by created_at
     limit 500
  )
  update public.restaurant_commandes c
     set consommation = public.calculer_consommation_commande(c.id)
    from a
   where c.id = a.id;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.figer_consommation_commandes() from public, anon, authenticated;
grant execute on function public.figer_consommation_commandes() to service_role;

-- Tâche Restaurant : commandes de démonstration en cours (acceptation à
-- 5 secondes en secours, étapes simulées), en plus des travaux existants.
create or replace function public.restaurant_demo_a_traiter()
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.restaurant_commandes c
     where c.demonstration
       and c.statut in ('nouvelle', 'acceptee', 'en_preparation', 'prete', 'en_livraison')
       and c.created_at > now() - interval '1 day'
  );
$$;
revoke execute on function public.restaurant_demo_a_traiter() from public, anon, authenticated;
grant execute on function public.restaurant_demo_a_traiter() to service_role;

do $$
declare
  def text;
begin
  select pg_get_functiondef('public.restaurant_a_traiter()'::regprocedure) into def;
  if position('restaurant_demo_a_traiter' in def) = 0 then
    -- Ajoute « or public.restaurant_demo_a_traiter() » au résultat existant.
    def := regexp_replace(def, '\$function\$\s*select', '$function$
  select public.restaurant_demo_a_traiter() or');
    execute def;
  end if;
end;
$$;

-- 7. Purge quotidienne des données des visiteurs (à blanc tant que
--    demo_reglages.purge_active est faux) ---------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-demo-purge') then
    perform cron.unschedule('akilai-demo-purge');
  end if;
  perform cron.schedule('akilai-demo-purge', '23 3 * * *', $cmd$
  select net.http_post(
    url := 'https://app.akilai.sn/api/restaurant/demo/purge',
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
