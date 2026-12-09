-- ============================================================================
-- Migration 025 — Socle multi-canal (phase 1a)
--
-- 1. conversations : une conversation par contact et par compte de canal
--    (statut, assignation, IA active ou en pause, fenêtre de réponse, non-lus,
--    étiquettes).
-- 2. messages : messages entrants et sortants au format commun (tous canaux).
-- 3. notes_conversation : notes internes de l'équipe.
-- 4. Passage de main à un humain : réglages par assistant (sujets sensibles,
--    délai de reprise de l'IA, notification WhatsApp préparée, désactivée).
-- 5. Surveillance des numéros : dernier entrant Twilio, dernier écho Meta,
--    alerte (backoffice).
-- 6. Le numéro d'AkilAI (compte Twilio principal) reçoit sa ligne
--    channel_accounts « interne » : les conversations ont toutes un compte de
--    canal ; aucune étape de connexion ne s'applique à cette ligne.
-- 7. Migration rejouable des données de conversations_whatsapp
--    (migrer_conversations_whatsapp, sans doublon grâce à messages.ancien_id).
--    conversations_whatsapp n'est pas supprimée : elle sera verrouillée en
--    lecture seule (archive) une fois le nouveau code déployé (migration 026).
--
-- Droits (règle n° 1) : RLS activée, lecture des propres lignes pour
-- authenticated, toutes les écritures par service_role.
-- ============================================================================

-- --- 1. Colonnes ajoutées ------------------------------------------------------

alter table public.channel_accounts
  add column if not exists numero_interne boolean not null default false,
  add column if not exists dernier_entrant_twilio_le timestamptz,
  add column if not exists dernier_echo_meta_le timestamptz,
  add column if not exists alerte_surveillance text,
  add column if not exists alerte_surveillance_le timestamptz;

grant select (numero_interne, dernier_entrant_twilio_le, dernier_echo_meta_le)
  on public.channel_accounts to authenticated;

comment on column public.channel_accounts.numero_interne is
  'Numéro d''AkilAI sur le compte Twilio principal : aucune étape de connexion (sous-compte, Sender) ne s''y applique.';
comment on column public.channel_accounts.alerte_surveillance is
  'Alerte de surveillance (backoffice) : échos Meta sans entrant Twilio, ou aucun entrant après une (re)connexion.';

alter table public.automatisations
  add column if not exists sujets_sensibles text[] not null
    default array['réclamation', 'remboursement', 'gros montant']::text[],
  add column if not exists delai_reprise_ia_minutes integer not null default 120,
  add column if not exists notifier_transfert_whatsapp boolean not null default false;

alter table public.automatisations drop constraint if exists automatisations_delai_reprise_ia_check;
alter table public.automatisations add constraint automatisations_delai_reprise_ia_check
  check (delai_reprise_ia_minutes between 0 and 10080);

comment on column public.automatisations.delai_reprise_ia_minutes is
  'Reprise automatique de l''IA après ce délai sans message humain dans la conversation (0 = jamais).';
comment on column public.automatisations.notifier_transfert_whatsapp is
  'Préparé pour plus tard : prévenir le commerçant sur WhatsApp à chaque transfert (désactivé).';

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (
  type = any (array[
    'reponse_ticket', 'ticket_resolu', 'rappel_paiement', 'automatisation_activee',
    'whatsapp_connecte', 'whatsapp_erreur', 'transfert_humain', 'alerte_numero'
  ]::text[])
);

-- --- 2. Tables ----------------------------------------------------------------

create or replace function public.maj_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function public.maj_updated_at() from public, anon, authenticated;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  channel_account_id uuid references public.channel_accounts(id) on delete set null,
  canal text not null check (canal in ('whatsapp', 'messenger', 'instagram', 'facebook', 'tiktok', 'linkedin', 'email')),
  statut text not null default 'ouvert' check (statut in ('ouvert', 'en_attente', 'resolu')),
  assigne_a uuid references public.profils(id) on delete set null,
  ia_active boolean not null default true,
  ia_pause_raison text check (ia_pause_raison in ('echo_humain', 'transfert_outil', 'manuel')),
  ia_pause_le timestamptz,
  ia_reprise_prevue_le timestamptz,
  dernier_message_le timestamptz,
  dernier_message_apercu text,
  dernier_entrant_le timestamptz,
  non_lus integer not null default 0 check (non_lus >= 0),
  etiquettes text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_pause_coherente check (ia_active or ia_pause_raison is not null),
  constraint conversations_unique unique nulls not distinct (gestionnaire_id, contact_id, canal, channel_account_id)
);

create index if not exists conversations_gestionnaire_recent_idx
  on public.conversations (gestionnaire_id, dernier_message_le desc nulls last);
create index if not exists conversations_contact_idx on public.conversations (contact_id);
create index if not exists conversations_reprise_idx
  on public.conversations (ia_reprise_prevue_le) where not ia_active;

drop trigger if exists conversations_maj_updated_at on public.conversations;
create trigger conversations_maj_updated_at before update on public.conversations
  for each row execute function public.maj_updated_at();

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  canal text not null,
  direction text not null check (direction in ('entrant', 'sortant')),
  auteur text not null check (auteur in ('client', 'ia', 'humain', 'systeme')),
  type text not null default 'texte' check (type in ('texte', 'audio', 'image', 'document', 'autre')),
  contenu text,
  media_url text,
  media_type text,
  transcription text,
  identifiant_fournisseur text unique,
  statut_livraison text check (
    statut_livraison is null or statut_livraison in
      ('recu', 'en_attente', 'en_file', 'envoye', 'livre', 'lu', 'non_livre', 'echec')
  ),
  erreur_livraison text,
  importe boolean not null default false,
  metadonnees jsonb not null default '{}'::jsonb,
  ancien_id uuid unique,
  created_at timestamptz not null default now(),
  enregistre_le timestamptz not null default now(),
  constraint messages_auteur_direction check (
    (direction = 'entrant' and auteur = 'client') or (direction = 'sortant' and auteur <> 'client')
  )
);

create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at);
create index if not exists messages_gestionnaire_idx on public.messages (gestionnaire_id, created_at desc);
create index if not exists messages_contact_idx on public.messages (contact_id, created_at desc);

create table if not exists public.notes_conversation (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  auteur_id uuid references public.profils(id) on delete set null,
  contenu text not null check (length(contenu) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index if not exists notes_conversation_idx on public.notes_conversation (conversation_id, created_at);

-- Droits : lecture des propres lignes, écritures serveur uniquement.
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.notes_conversation enable row level security;

revoke all on public.conversations, public.messages, public.notes_conversation from anon, authenticated;
grant select on public.conversations, public.messages, public.notes_conversation to authenticated;
grant select, insert, update, delete on public.conversations, public.messages, public.notes_conversation to service_role;

drop policy if exists "conversations lecture du gestionnaire" on public.conversations;
create policy "conversations lecture du gestionnaire" on public.conversations
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "messages lecture du gestionnaire" on public.messages;
create policy "messages lecture du gestionnaire" on public.messages
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);
drop policy if exists "notes lecture du gestionnaire" on public.notes_conversation;
create policy "notes lecture du gestionnaire" on public.notes_conversation
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

-- Activité d'une conversation, en une seule mise à jour atomique (compteur de
-- non-lus, dernier message, dernier entrant du client pour la fenêtre de 24 h,
-- réouverture d'une conversation résolue quand le client réécrit).
create or replace function public.enregistrer_activite_conversation(
  p_conversation uuid,
  p_entrant boolean,
  p_date timestamptz,
  p_apercu text
)
returns void
language sql
set search_path = ''
as $$
  update public.conversations c
     set dernier_message_le = greatest(coalesce(c.dernier_message_le, p_date), p_date),
         dernier_message_apercu = case
           when c.dernier_message_le is null or p_date >= c.dernier_message_le then left(p_apercu, 200)
           else c.dernier_message_apercu end,
         dernier_entrant_le = case
           when p_entrant then greatest(coalesce(c.dernier_entrant_le, p_date), p_date)
           else c.dernier_entrant_le end,
         non_lus = c.non_lus + case when p_entrant then 1 else 0 end,
         statut = case when p_entrant and c.statut = 'resolu' then 'ouvert' else c.statut end
   where c.id = p_conversation;
$$;
revoke execute on function public.enregistrer_activite_conversation(uuid, boolean, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.enregistrer_activite_conversation(uuid, boolean, timestamptz, text) to service_role;

-- --- 3. Ligne channel_accounts du numéro d'AkilAI (compte principal) ----------

insert into public.channel_accounts (
  gestionnaire_id, canal, fournisseur, statut, etape, mode, numero_e164,
  automatisation_id, statut_fournisseur, numero_interne
)
select a.gestionnaire_id, 'whatsapp', 'twilio', 'en_ligne', 'termine', 'api_seule', '+33758734484',
       a.id, 'ONLINE', true
  from public.automatisations a
 where regexp_replace(coalesce(a.numero_whatsapp, ''), '^whatsapp:', '') = '+33758734484'
 limit 1
on conflict (canal, numero_e164) do nothing;

-- --- 4. Migration des données (rejouable) ------------------------------------

create or replace function public.migrer_conversations_whatsapp()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source bigint;
  v_migres bigint;
begin
  -- Compte de canal de chaque ancien message :
  --   a) entrant Twilio : numéro « To » de l'événement webhook ;
  --   b) sortant Twilio connu : numéro « From » de l'événement (écho) ;
  --   c) écho Meta : WABA de l'événement ;
  --   d) sinon (anciens messages sans identifiant, réponses de l'IA) : compte
  --      du message précédent du même contact, à défaut du suivant, à défaut
  --      le premier compte du gestionnaire.
  drop table if exists tmp_migration;
  create temporary table tmp_migration on commit drop as
  with base as (
    select cw.*,
           coalesce(
             (select ca.id
                from public.webhook_events we
                join public.channel_accounts ca
                  on ca.canal = 'whatsapp'
                 and ca.gestionnaire_id = cw.gestionnaire_id
                 and ca.numero_e164 = regexp_replace(
                       case when cw.direction = 'entrant' then we.charge_utile->>'To'
                            else we.charge_utile->>'From' end, '^whatsapp:', '')
               where we.fournisseur = 'twilio'
                 and we.identifiant_fournisseur = cw.identifiant_fournisseur
               limit 1),
             (select ca.id
                from public.webhook_events we
                join public.channel_accounts ca
                  on ca.canal = 'whatsapp'
                 and ca.gestionnaire_id = cw.gestionnaire_id
                 and ca.waba_id = we.compte_fournisseur
               where we.fournisseur = 'meta'
                 and we.identifiant_fournisseur = 'echo:' || cw.identifiant_fournisseur
               limit 1)
           ) as canal_trouve
      from public.conversations_whatsapp cw
  ),
  groupes as (
    select b.*,
           count(b.canal_trouve) over (partition by b.gestionnaire_id, b.contact_id
                                        order by b.created_at, b.id) as grp
      from base b
  ),
  rempli as (
    select g.*,
           first_value(g.canal_trouve) over (partition by g.gestionnaire_id, g.contact_id, g.grp
                                             order by g.created_at, g.id) as canal_precedent,
           first_value(g.canal_trouve) over (partition by g.gestionnaire_id, g.contact_id
                                             order by (g.canal_trouve is null), g.created_at, g.id) as canal_premier
      from groupes g
  )
  select r.*,
         coalesce(
           r.canal_trouve,
           r.canal_precedent,
           r.canal_premier,
           (select ca.id from public.channel_accounts ca
             where ca.gestionnaire_id = r.gestionnaire_id and ca.canal = 'whatsapp'
             order by ca.numero_interne desc, ca.created_at
             limit 1)
         ) as channel_account_final
    from rempli r;

  insert into public.conversations (gestionnaire_id, contact_id, canal, channel_account_id)
  select distinct t.gestionnaire_id, t.contact_id, 'whatsapp', t.channel_account_final
    from tmp_migration t
  on conflict on constraint conversations_unique do nothing;

  insert into public.messages (
    conversation_id, gestionnaire_id, contact_id, canal, direction, auteur, type,
    contenu, media_url, media_type, transcription, identifiant_fournisseur,
    statut_livraison, erreur_livraison, importe, metadonnees, ancien_id, created_at
  )
  select c.id, t.gestionnaire_id, t.contact_id, 'whatsapp', t.direction,
         case when t.direction = 'entrant' then 'client' else coalesce(t.auteur, 'ia') end,
         t.type_message,
         t.contenu,
         t.audio_url,
         case when t.type_message = 'audio' then 'audio' end,
         case when t.type_message = 'audio' and t.contenu is not null
                   and t.contenu not like '(message vocal%' then t.contenu end,
         t.identifiant_fournisseur,
         t.statut_livraison, t.erreur_livraison, t.importe,
         jsonb_strip_nulls(jsonb_build_object(
           'migre_depuis', 'conversations_whatsapp',
           'compte_deduit', case when t.canal_trouve is null then true end
         )),
         t.id, t.created_at
    from tmp_migration t
    join public.conversations c
      on c.gestionnaire_id = t.gestionnaire_id
     and c.contact_id = t.contact_id
     and c.canal = 'whatsapp'
     and c.channel_account_id is not distinct from t.channel_account_final
  on conflict do nothing;

  -- Récapitulatif des conversations (sans toucher aux non-lus ni à la pause).
  update public.conversations c
     set dernier_message_le = s.dernier,
         dernier_message_apercu = left(s.apercu, 200),
         dernier_entrant_le = s.dernier_entrant
    from (
      select m.conversation_id,
             max(m.created_at) as dernier,
             max(m.created_at) filter (where m.direction = 'entrant') as dernier_entrant,
             (array_agg(m.contenu order by m.created_at desc))[1] as apercu
        from public.messages m
       group by m.conversation_id
    ) s
   where s.conversation_id = c.id;

  select count(*) into v_source from public.conversations_whatsapp;
  select count(*) into v_migres
    from public.messages m
   where m.ancien_id in (select id from public.conversations_whatsapp);

  return jsonb_build_object(
    'source', v_source,
    'migres', v_migres,
    'conversations', (select count(*) from public.conversations),
    'messages_total', (select count(*) from public.messages)
  );
end;
$$;
revoke execute on function public.migrer_conversations_whatsapp() from public, anon, authenticated;
grant execute on function public.migrer_conversations_whatsapp() to service_role;

select public.migrer_conversations_whatsapp();

-- Surveillance : dates de départ reprises de l'historique.
update public.channel_accounts ca
   set dernier_entrant_twilio_le = s.dernier
  from (
    select c.channel_account_id, max(m.created_at) as dernier
      from public.messages m
      join public.conversations c on c.id = m.conversation_id
     where m.direction = 'entrant' and m.identifiant_fournisseur like 'SM%'
     group by c.channel_account_id
  ) s
 where s.channel_account_id = ca.id and ca.dernier_entrant_twilio_le is null;

update public.channel_accounts ca
   set dernier_echo_meta_le = s.dernier
  from (
    select compte_fournisseur, max(recu_le) as dernier
      from public.webhook_events
     where fournisseur = 'meta' and type_evenement = 'echo'
     group by compte_fournisseur
  ) s
 where ca.waba_id = s.compte_fournisseur and ca.dernier_echo_meta_le is null;

-- --- 5. Reprise automatique de l'IA par le job pg_cron existant ---------------

create or replace function public.travail_whatsapp_en_attente()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.evenements_webhook_a_reprendre(1))
      or exists (
        select 1
          from public.channel_accounts c
         where c.canal = 'whatsapp'
           and c.statut in ('en_cours', 'en_attente_verification')
           and coalesce(c.derniere_verification_le, c.created_at) < now() - interval '1 minute'
      )
      or exists (
        select 1
          from public.conversations v
         where not v.ia_active
           and v.ia_reprise_prevue_le <= now()
      );
$$;

-- Surveillance des numéros : un passage toutes les 10 minutes, même sans
-- autre travail en attente.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-surveillance-numeros') then
    perform cron.unschedule('akilai-surveillance-numeros');
  end if;
end $$;

select cron.schedule(
  'akilai-surveillance-numeros',
  '*/10 * * * *',
  $job$
  select net.http_post(
    url := 'https://app.akilai.sn/api/whatsapp/reprise',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || s.decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  )
  from vault.decrypted_secrets s
  where s.name = 'reprise_webhooks_secret';
  $job$
);
