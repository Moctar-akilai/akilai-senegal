-- ============================================================================
-- Migration 077 : coût réel par commande (facturation, étape 1)
-- ----------------------------------------------------------------------------
-- Pour fixer les prix définitifs, AkilAI mesure ce que coûte une commande :
--   * messages WhatsApp de la conversation autour de la commande (entrants et
--     sortants : frais Twilio par message) ;
--   * jetons OpenAI consommés par les réponses (gardés par le serveur dans
--     messages.metadonnees.mesures.openai.jetons, par modèle) ;
--   * modèles WhatsApp envoyés (couts_messages, prix réel relu chez Twilio).
-- La consommation est figée sur la commande 6 h après sa création
-- (restaurant_commandes.consommation), par un job pg_cron en SQL pur. Les
-- tarifs unitaires sont réglés dans le backoffice (tarifs_couts_reels) et
-- appliqués à l'affichage : changer un tarif recalcule tous les coûts.
-- ============================================================================

-- 1. Consommation figée de chaque commande.
alter table public.restaurant_commandes
  add column if not exists consommation jsonb;

comment on column public.restaurant_commandes.consommation is
  'Consommation figée 6 h après la commande : messages entrants/sortants de la conversation, jetons OpenAI par modèle, coût des modèles WhatsApp (calculer_consommation_commande).';

-- 2. Tarifs unitaires (backoffice seulement, une seule ligne).
create table if not exists public.tarifs_couts_reels (
  id boolean primary key default true check (id),
  -- Frais Twilio par message WhatsApp (USD), entrant et sortant.
  twilio_entrant_usd numeric(10, 5) not null default 0.005 check (twilio_entrant_usd >= 0),
  twilio_sortant_usd numeric(10, 5) not null default 0.005 check (twilio_sortant_usd >= 0),
  -- Prix OpenAI en USD par million de jetons : { "gpt-4o": { "entree": 2.5, "sortie": 10 } }.
  openai_usd_par_million jsonb not null default '{"gpt-4o": {"entree": 2.5, "sortie": 10}, "gpt-4o-mini": {"entree": 0.15, "sortie": 0.6}}'::jsonb,
  -- Conversion USD → EUR (le franc CFA suit l'euro à parité fixe).
  taux_usd_eur numeric(10, 6) not null default 0.92 check (taux_usd_eur > 0),
  -- Prix de comparaison par commande (provisoire, remplacé par les formules à l'étape 2).
  reference_commande_eur numeric(10, 2) not null default 0.83 check (reference_commande_eur >= 0),
  reference_commande_xof numeric(12, 0) not null default 300 check (reference_commande_xof >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profils(id) on delete set null
);

insert into public.tarifs_couts_reels (id) values (true) on conflict (id) do nothing;

alter table public.tarifs_couts_reels enable row level security;
-- Backoffice seulement : aucune policy ni aucun droit pour les clients.
revoke all on public.tarifs_couts_reels from anon, authenticated;
grant all on public.tarifs_couts_reels to service_role;

-- 3. Calcul de la consommation d'une commande.
-- Fenêtre : de 3 h avant la commande (au plus tôt la commande précédente de
-- la même conversation) à 6 h après (au plus tard la commande suivante).
create or replace function public.calculer_consommation_commande(p_commande uuid)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  with c as (
    select k.id, k.conversation_id, k.created_at,
           greatest(k.created_at - interval '3 hours',
                    coalesce((select max(p.created_at) from public.restaurant_commandes p
                               where p.conversation_id = k.conversation_id and p.created_at < k.created_at), '-infinity'::timestamptz)) as debut,
           least(k.created_at + interval '6 hours',
                 coalesce((select min(n.created_at) from public.restaurant_commandes n
                            where n.conversation_id = k.conversation_id and n.created_at > k.created_at), 'infinity'::timestamptz)) as fin
      from public.restaurant_commandes k
     where k.id = p_commande and k.conversation_id is not null
  ),
  m as (
    select msg.id, msg.direction, msg.auteur, msg.metadonnees
      from c
      join public.messages msg on msg.conversation_id = c.conversation_id
                              and msg.created_at >= c.debut and msg.created_at < c.fin
     where not coalesce(msg.importe, false)
  ),
  j as (
    select e.key as modele,
           sum(coalesce((e.value ->> 'entree')::bigint, 0)) as entree,
           sum(coalesce((e.value ->> 'sortie')::bigint, 0)) as sortie,
           sum(coalesce((e.value ->> 'appels')::bigint, 0)) as appels
      from m,
           jsonb_each(case when jsonb_typeof(m.metadonnees -> 'mesures' -> 'openai' -> 'jetons') = 'object'
                           then m.metadonnees -> 'mesures' -> 'openai' -> 'jetons' else '{}'::jsonb end) e
     group by e.key
  ),
  t as (
    select coalesce(cm.devise, 'USD') as devise, sum(coalesce(cm.montant, cm.montant_estime, 0)) as montant, count(*) as nb
      from m join public.couts_messages cm on cm.message_id = m.id
     group by coalesce(cm.devise, 'USD')
  )
  select case when not exists (select 1 from c) then null else jsonb_build_object(
    'entrants', (select count(*) from m where m.direction = 'entrant'),
    'sortants', (select count(*) from m where m.direction = 'sortant'),
    'sortants_ia', (select count(*) from m where m.direction = 'sortant' and m.auteur = 'ia'),
    'jetons', coalesce((select jsonb_object_agg(j.modele, jsonb_build_object('entree', j.entree, 'sortie', j.sortie, 'appels', j.appels)) from j), '{}'::jsonb),
    'modeles', coalesce((select jsonb_object_agg(t.devise, jsonb_build_object('montant', t.montant, 'nombre', t.nb)) from t), '{}'::jsonb),
    'fenetre', (select jsonb_build_object('debut', c.debut, 'fin', c.fin) from c),
    'calcule_le', now()
  ) end;
$$;

revoke execute on function public.calculer_consommation_commande(uuid) from public, anon, authenticated;
grant execute on function public.calculer_consommation_commande(uuid) to service_role;

-- 4. Commandes à figer : créées il y a plus de 6 h (moins de 60 jours), 500 par passage.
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

-- 5. Job pg_cron (SQL seulement, aucun appel HTTP) toutes les 15 minutes.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-consommation-commandes') then
    perform cron.unschedule('akilai-consommation-commandes');
  end if;
  perform cron.schedule('akilai-consommation-commandes', '*/15 * * * *', 'select public.figer_consommation_commandes()');
end;
$$;
