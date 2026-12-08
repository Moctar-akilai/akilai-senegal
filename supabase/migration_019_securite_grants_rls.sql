-- =============================================================================
-- Migration 019 : verrouillage des droits (GRANT, RLS, colonnes sensibles)
-- Appliquée sur la prod (projet « Akilai », ref yzcrpwbnpgkyadnspvuo) le 8 décembre 2026.
--
-- Constat (tests du 8 décembre 2026, en transaction annulée, rôle authenticated
-- avec le jeton d'un client non admin) : grâce aux privilèges par défaut de
-- Supabase (anon et authenticated ont tous les droits sur chaque table) et aux
-- policies « for all » sur ses propres lignes, un client pouvait depuis le
-- navigateur, avec la clé anon :
--   - passer profils.est_admin à true (accès au backoffice) et écrire profils.notes ;
--   - modifier parametres_compte.plan, limite_assistants, numero_whatsapp, whatsapp_* ;
--   - créer des assistants au-delà de sa limite et s'attribuer un numero_whatsapp ;
--   - écrire un ticket_messages avec auteur = 'support' ;
--   - vider n'importe quelle table avec TRUNCATE (non soumis à la RLS), même en anon.
--
-- Principe retenu : toutes les écritures de l'application passent par le
-- serveur avec la clé service_role (routes /api/dashboard/write, /api/admin/write,
-- webhook WhatsApp). Le navigateur et le client « anon + cookies » ne font que
-- lire (src/app/dashboard/page.tsx : contacts, conversations_whatsapp,
-- automatisations). On ne laisse donc à authenticated que la lecture de ses
-- propres lignes, et rien à anon.
--
-- Défense en profondeur : des déclencheurs refusent aux rôles anon/authenticated
-- toute modification des colonnes sensibles, même si un GRANT d'écriture était
-- rajouté par erreur plus tard. service_role et les fonctions security definer
-- (propriétaire postgres) ne sont pas concernés.
-- =============================================================================

begin;

-- 1. Remise à plat des droits sur toutes les tables du schéma public -----------
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('revoke all on table public.%I from anon, authenticated, public', t.tablename);
    execute format('grant all on table public.%I to service_role', t.tablename);
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- Séquences (aucune aujourd'hui, par précaution)
revoke all on all sequences in schema public from anon, authenticated, public;
grant usage, select on all sequences in schema public to service_role;

-- 2. Lecture seule pour le client connecté, sur ses propres lignes ---------------
-- Non accordées volontairement :
--   - integrations : contient des jetons (chiffrés) qui ne doivent jamais
--     atteindre le navigateur ;
--   - abonnements, leads, couts_infrastructure, depenses_acquisition : backoffice.
grant select on table
  public.profils,
  public.parametres_compte,
  public.automatisations,
  public.programmations,
  public.contacts,
  public.conversations_whatsapp,
  public.tickets,
  public.ticket_messages,
  public.notifications,
  public.factures
to authenticated;

-- 3. Policies : rôle authenticated explicite, lecture seule -----------------------
drop policy if exists "automatisations du gestionnaire" on public.automatisations;
drop policy if exists "contacts du gestionnaire" on public.contacts;
drop policy if exists "conversations du gestionnaire" on public.conversations_whatsapp;
drop policy if exists "factures visibles par leur gestionnaire" on public.factures;
drop policy if exists "integrations du gestionnaire" on public.integrations;
drop policy if exists "notifications du gestionnaire" on public.notifications;
drop policy if exists "parametres du gestionnaire" on public.parametres_compte;
drop policy if exists "profil insérable par son propriétaire" on public.profils;
drop policy if exists "profil modifiable par son propriétaire" on public.profils;
drop policy if exists "profil visible par son propriétaire" on public.profils;
drop policy if exists "programmations via automatisation du gestionnaire" on public.programmations;
drop policy if exists "messages via ticket du gestionnaire" on public.ticket_messages;
drop policy if exists "tickets du gestionnaire" on public.tickets;

create policy "profil visible par son propriétaire" on public.profils
  for select to authenticated using ((select auth.uid()) = id);

create policy "parametres visibles par leur gestionnaire" on public.parametres_compte
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

create policy "automatisations visibles par leur gestionnaire" on public.automatisations
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

create policy "programmations visibles par leur gestionnaire" on public.programmations
  for select to authenticated using (exists (
    select 1 from public.automatisations a
    where a.id = programmations.automatisation_id and a.gestionnaire_id = (select auth.uid())
  ));

create policy "contacts visibles par leur gestionnaire" on public.contacts
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

create policy "conversations visibles par leur gestionnaire" on public.conversations_whatsapp
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

create policy "tickets visibles par leur gestionnaire" on public.tickets
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

create policy "messages visibles via ticket du gestionnaire" on public.ticket_messages
  for select to authenticated using (exists (
    select 1 from public.tickets t
    where t.id = ticket_messages.ticket_id and t.gestionnaire_id = (select auth.uid())
  ));

-- Prête si un jour l'insertion est ouverte au navigateur (aucun GRANT insert
-- aujourd'hui) : un client ne peut écrire qu'en son nom, sur ses tickets.
create policy "messages client sur ses tickets" on public.ticket_messages
  for insert to authenticated with check (
    auteur = 'client' and exists (
      select 1 from public.tickets t
      where t.id = ticket_messages.ticket_id and t.gestionnaire_id = (select auth.uid())
    )
  );

create policy "notifications visibles par leur gestionnaire" on public.notifications
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

create policy "factures visibles par leur gestionnaire" on public.factures
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

-- integrations, abonnements, leads, couts_infrastructure, depenses_acquisition :
-- RLS activée, aucune policy, aucun GRANT client => réservées au serveur.

-- 4. Déclencheurs de garde (défense en profondeur) -----------------------------
-- Arguments : 'insert_interdit' (optionnel) puis la liste des colonnes protégées.
create or replace function public.proteger_colonnes_sensibles()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  i int := 0;
  col text;
  avant jsonb;
  apres jsonb;
begin
  if current_user not in ('anon', 'authenticated') then
    return coalesce(new, old);
  end if;

  if tg_nargs > 0 and tg_argv[0] = 'insert_interdit' then
    if tg_op = 'INSERT' then
      raise exception 'Création interdite depuis le client sur %', tg_table_name
        using errcode = '42501';
    end if;
    i := 1;
  end if;

  if tg_op = 'UPDATE' then
    avant := to_jsonb(old);
    apres := to_jsonb(new);
    while i < tg_nargs loop
      col := tg_argv[i];
      if (avant -> col) is distinct from (apres -> col) then
        raise exception 'Modification de %.% interdite depuis le client', tg_table_name, col
          using errcode = '42501';
      end if;
      i := i + 1;
    end loop;
  end if;

  return new;
end;
$$;

revoke execute on function public.proteger_colonnes_sensibles() from public, anon, authenticated;

drop trigger if exists proteger_colonnes_profils on public.profils;
create trigger proteger_colonnes_profils
  before insert or update on public.profils
  for each row execute function public.proteger_colonnes_sensibles(
    'insert_interdit', 'id', 'est_admin', 'notes', 'created_at');

drop trigger if exists proteger_colonnes_parametres_compte on public.parametres_compte;
create trigger proteger_colonnes_parametres_compte
  before insert or update on public.parametres_compte
  for each row execute function public.proteger_colonnes_sensibles(
    'insert_interdit', 'gestionnaire_id', 'plan', 'limite_assistants', 'numero_whatsapp',
    'whatsapp_waba_id', 'whatsapp_phone_number_id', 'whatsapp_mode_connexion');

drop trigger if exists proteger_colonnes_automatisations on public.automatisations;
create trigger proteger_colonnes_automatisations
  before insert or update on public.automatisations
  for each row execute function public.proteger_colonnes_sensibles(
    'insert_interdit', 'gestionnaire_id', 'numero_whatsapp');

create or replace function public.verifier_auteur_ticket_message()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') and new.auteur is distinct from 'client' then
    raise exception 'Un client ne peut écrire qu''en tant qu''auteur « client »'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.verifier_auteur_ticket_message() from public, anon, authenticated;

drop trigger if exists verifier_auteur_ticket_message on public.ticket_messages;
create trigger verifier_auteur_ticket_message
  before insert or update on public.ticket_messages
  for each row execute function public.verifier_auteur_ticket_message();

-- 5. Privilèges par défaut des futurs objets créés par postgres -----------------
-- Toute nouvelle table devra recevoir ses GRANT explicites (règle n° 1 de CLAUDE.md).
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

commit;
