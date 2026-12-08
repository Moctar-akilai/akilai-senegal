-- =============================================================================
-- Migration 020 : file d'attente des webhooks + suivi de livraison WhatsApp
-- Appliquée sur la prod (projet « Akilai », ref yzcrpwbnpgkyadnspvuo) le 8 décembre 2026.
--
-- 1. webhook_events : chaque requête entrante d'un fournisseur (Twilio
--    aujourd'hui, Meta plus tard) est enregistrée telle quelle avant tout
--    traitement. Le webhook répond 200 immédiatement, le traitement se fait
--    en arrière-plan, et les événements restés en « recu » ou en « echec »
--    sont repris (3 tentatives au plus, voir migration 021).
--    Dédoublonnage : contrainte unique (fournisseur, identifiant_fournisseur).
--      - message entrant Twilio : identifiant = MessageSid ;
--      - rappel de statut Twilio : identifiant = MessageSid + ':' + statut
--        (+ ':' + EventType s'il existe), car un même message sortant reçoit
--        plusieurs rappels (queued, sent, delivered, read…) qui partagent
--        son MessageSid.
--    Table réservée au serveur : RLS activée, aucune policy, aucun GRANT à
--    anon / authenticated (les charges utiles contiennent des numéros et
--    des contenus de messages).
--
-- 2. conversations_whatsapp : identifiant du message chez le fournisseur
--    (unique), statut de livraison, auteur des messages sortants
--    (ia / humain / systeme) et erreur de livraison. La lecture par le client
--    reste celle de la migration 019 (SELECT sur ses propres lignes).
-- =============================================================================

begin;

-- 1. webhook_events -----------------------------------------------------------
create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  fournisseur text not null check (fournisseur in ('twilio', 'meta')),
  type_evenement text not null
    check (type_evenement in ('message', 'message_entrant', 'echo', 'statut', 'autre')),
  identifiant_fournisseur text not null,
  -- AccountSid Twilio (compte principal ou sous-compte) : sert à savoir avec
  -- quel compte répondre une fois les sous-comptes en place.
  compte_fournisseur text,
  charge_utile jsonb not null,
  statut text not null default 'recu'
    check (statut in ('recu', 'en_cours', 'traite', 'echec')),
  tentatives integer not null default 0 check (tentatives >= 0),
  derniere_erreur text,
  recu_le timestamptz not null default now(),
  mis_a_jour_le timestamptz not null default now(),
  traite_le timestamptz,
  constraint webhook_events_fournisseur_identifiant_key
    unique (fournisseur, identifiant_fournisseur)
);

create index if not exists idx_webhook_events_a_reprendre
  on public.webhook_events (mis_a_jour_le)
  where statut <> 'traite';

alter table public.webhook_events enable row level security;
revoke all on table public.webhook_events from public, anon, authenticated;
grant all on table public.webhook_events to service_role;

comment on table public.webhook_events is
  'File d''attente des webhooks fournisseurs (Twilio, Meta). Réservée au serveur (service_role).';

-- Réserve un événement pour traitement (passage atomique en « en_cours » et
-- incrément du nombre de tentatives). Ne renvoie rien si l'événement est
-- déjà traité, en cours de traitement récent, ou a épuisé ses tentatives.
-- Un « en_cours » de plus de 10 minutes est considéré comme abandonné
-- (fonction interrompue) et peut être repris.
create or replace function public.reserver_evenement_webhook(
  p_id uuid,
  p_max_tentatives integer default 3
)
returns setof public.webhook_events
language sql
set search_path = ''
as $$
  update public.webhook_events
     set statut = 'en_cours',
         tentatives = tentatives + 1,
         mis_a_jour_le = now()
   where id = p_id
     and tentatives < p_max_tentatives
     and (
       statut in ('recu', 'echec')
       or (statut = 'en_cours' and mis_a_jour_le < now() - interval '10 minutes')
     )
  returning *;
$$;

-- Événements à reprendre : restés en « recu » ou en « echec » depuis plus de
-- 2 minutes (laisse le temps au traitement immédiat), ou bloqués en
-- « en_cours » depuis plus de 10 minutes, avec moins de 3 tentatives.
create or replace function public.evenements_webhook_a_reprendre(
  p_limite integer default 20,
  p_max_tentatives integer default 3
)
returns setof uuid
language sql
stable
set search_path = ''
as $$
  select id
    from public.webhook_events
   where tentatives < p_max_tentatives
     and (
       (statut in ('recu', 'echec') and mis_a_jour_le < now() - interval '2 minutes')
       or (statut = 'en_cours' and mis_a_jour_le < now() - interval '10 minutes')
     )
   order by recu_le
   limit p_limite;
$$;

revoke execute on function public.reserver_evenement_webhook(uuid, integer) from public, anon, authenticated;
revoke execute on function public.evenements_webhook_a_reprendre(integer, integer) from public, anon, authenticated;
grant execute on function public.reserver_evenement_webhook(uuid, integer) to service_role;
grant execute on function public.evenements_webhook_a_reprendre(integer, integer) to service_role;

-- 2. conversations_whatsapp ---------------------------------------------------
alter table public.conversations_whatsapp
  add column if not exists identifiant_fournisseur text,
  add column if not exists statut_livraison text,
  add column if not exists auteur text,
  add column if not exists erreur_livraison text;

alter table public.conversations_whatsapp
  drop constraint if exists conversations_whatsapp_identifiant_fournisseur_key,
  add constraint conversations_whatsapp_identifiant_fournisseur_key unique (identifiant_fournisseur);

alter table public.conversations_whatsapp
  drop constraint if exists conversations_whatsapp_statut_livraison_check,
  add constraint conversations_whatsapp_statut_livraison_check check (
    statut_livraison is null
    or statut_livraison in ('recu', 'en_attente', 'en_file', 'envoye', 'livre', 'lu', 'non_livre', 'echec')
  );

alter table public.conversations_whatsapp
  drop constraint if exists conversations_whatsapp_auteur_check,
  add constraint conversations_whatsapp_auteur_check check (
    auteur is null or auteur in ('ia', 'humain', 'systeme')
  );

-- Un message entrant n'a pas d'auteur « sortant ».
alter table public.conversations_whatsapp
  drop constraint if exists conversations_whatsapp_auteur_direction_check,
  add constraint conversations_whatsapp_auteur_direction_check check (
    direction = 'sortant' or auteur is null
  );

-- Historique : les messages sortants existants ont tous été envoyés par
-- l'assistant, sauf le message automatique hors horaires.
update public.conversations_whatsapp
   set auteur = case
     when contenu = 'Nous sommes actuellement fermés, nous reviendrons vers vous dès que possible.'
       then 'systeme'
     else 'ia'
   end
 where direction = 'sortant' and auteur is null;

-- Recherche du dernier message entrant d'un contact (fenêtre de 24 h).
create index if not exists idx_conversations_contact_direction_date
  on public.conversations_whatsapp (contact_id, direction, created_at desc);

commit;
