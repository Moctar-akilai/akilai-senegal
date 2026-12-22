-- ============================================================================
-- Migration 042 : Agenda et Statistiques (refonte, étape 7)
--
-- 1. Rendez-vous : date du dernier déplacement, nombre de déplacements et
--    date d'annulation. Posés par un déclencheur sur toute modification de
--    la ligne (outil de l'assistant, agenda du dashboard, synchronisation
--    avec Google par la reprise) : aucun chemin d'écriture n'est oublié.
--    Rattrapage : les rendez-vous déjà annulés reçoivent leur date de
--    modification comme date d'annulation.
-- 2. statistiques_tableau(gestionnaire, debut, fin, fuseau) : chiffres de la
--    page Statistiques calculés en base (messages, rendez-vous, campagnes,
--    publications, crédits). Security definer, appelée seulement par le
--    serveur (service_role) avec le gestionnaire de la session : execute
--    révoqué à public, anon et authenticated.
-- Aucune nouvelle table.
-- ============================================================================

alter table public.rendez_vous
  add column if not exists deplace_le timestamptz,
  add column if not exists nb_deplacements integer not null default 0 check (nb_deplacements >= 0),
  add column if not exists annule_le timestamptz;

create or replace function public.suivre_modification_rendez_vous()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.debut is distinct from old.debut and new.statut = 'prevu' then
    new.deplace_le := now();
    new.nb_deplacements := coalesce(old.nb_deplacements, 0) + 1;
  end if;
  if new.statut = 'annule' and old.statut is distinct from 'annule' then
    new.annule_le := coalesce(new.annule_le, now());
  elsif new.statut = 'prevu' and old.statut = 'annule' then
    new.annule_le := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.suivre_modification_rendez_vous() from public, anon, authenticated;

drop trigger if exists rendez_vous_suivi_modification on public.rendez_vous;
create trigger rendez_vous_suivi_modification
  before update on public.rendez_vous
  for each row execute function public.suivre_modification_rendez_vous();

update public.rendez_vous set annule_le = updated_at where statut = 'annule' and annule_le is null;

create index if not exists rendez_vous_gestionnaire_cree_idx on public.rendez_vous (gestionnaire_id, created_at desc);
create index if not exists envois_campagne_gestionnaire_envoi_idx on public.envois_campagne (gestionnaire_id, envoye_le) where envoye_le is not null;

create or replace function public.statistiques_tableau(
  p_gestionnaire uuid,
  p_debut timestamptz,
  p_fin timestamptz,
  p_fuseau text default 'Africa/Dakar'
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
with
-- Messages de la période (hors historique importé).
msg as (
  select m.id, m.conversation_id, m.canal, m.direction, m.auteur, m.created_at, m.metadonnees->>'source' as source
  from public.messages m
  where m.gestionnaire_id = p_gestionnaire
    and m.created_at >= p_debut and m.created_at < p_fin
    and not m.importe
),
-- Réponses : assistant ou équipe, sans les campagnes ni les rappels.
reponses as (
  select * from msg
  where direction = 'sortant' and auteur in ('ia', 'humain')
    and coalesce(source, '') not in ('campagne', 'campagne_test', 'rappel_rendez_vous')
),
conv_entrantes as (
  select conversation_id, min(created_at) as premier_entrant
  from msg where direction = 'entrant'
  group by conversation_id
),
conv_reponses as (
  select c.conversation_id,
    bool_or(r.auteur = 'ia') as ia,
    bool_or(r.auteur = 'humain') as humain
  from conv_entrantes c
  left join reponses r on r.conversation_id = c.conversation_id
  group by c.conversation_id
),
delais as (
  select extract(epoch from (
    select min(r.created_at) from public.messages r
    where r.conversation_id = c.conversation_id
      and r.direction = 'sortant' and r.auteur in ('ia', 'humain')
      and r.created_at > c.premier_entrant
      and r.created_at < c.premier_entrant + interval '7 days'
      and coalesce(r.metadonnees->>'source', '') not in ('campagne', 'campagne_test', 'rappel_rendez_vous')
  ) - c.premier_entrant) as secondes
  from conv_entrantes c
),
jours as (
  select to_char(created_at at time zone p_fuseau, 'YYYY-MM-DD') as jour, count(*) as n
  from msg where direction = 'entrant'
  group by 1
),
rdv as (
  select source, created_at, deplace_le, annule_le from public.rendez_vous
  where gestionnaire_id = p_gestionnaire
    and ((created_at >= p_debut and created_at < p_fin)
      or (deplace_le >= p_debut and deplace_le < p_fin)
      or (annule_le >= p_debut and annule_le < p_fin))
),
envois as (
  select statut, livre_le, lu_le, repondu_le, credits from public.envois_campagne
  where gestionnaire_id = p_gestionnaire and envoye_le >= p_debut and envoye_le < p_fin
),
couts as (
  select devise, sum(coalesce(montant, montant_estime, 0)) as montant
  from public.couts_messages
  where gestionnaire_id = p_gestionnaire and nature = 'campagne'
    and created_at >= p_debut and created_at < p_fin
  group by devise
),
versions as (
  select v.id, v.reseau, v.publie_le, v.lien_publie, p.id as publication_id, coalesce(p.titre, left(v.texte, 80)) as titre,
    s.vues, s.reactions, s.commentaires, s.partages
  from public.publication_versions v
  join public.publications p on p.id = v.publication_id
  left join lateral (
    select st.vues, st.reactions, st.commentaires, st.partages from public.publication_statistiques st
    where st.version_id = v.id and not st.simulation
    order by st.releve_le desc limit 1
  ) s on true
  where v.gestionnaire_id = p_gestionnaire and v.statut = 'publie' and not v.simulation
    and v.publie_le >= p_debut and v.publie_le < p_fin
),
credits as (
  select module,
    sum(case when type = 'debit' then montant when type = 'remboursement' then -montant else 0 end) as consommes
  from public.mouvements_credits
  where gestionnaire_id = p_gestionnaire and created_at >= p_debut and created_at < p_fin and type in ('debit', 'remboursement')
  group by module
)
select jsonb_build_object(
  'messages', jsonb_build_object(
    'conversations', (select count(distinct conversation_id) from msg),
    'recus', (select count(*) from msg where direction = 'entrant'),
    'reponsesIa', (select count(*) from reponses where auteur = 'ia'),
    'reponsesEquipe', (select count(*) from reponses where auteur = 'humain'),
    'conversationsRecues', (select count(*) from conv_reponses),
    'conversationsIaSeule', (select count(*) from conv_reponses where ia and not humain),
    'transferts', (select count(*) from public.notifications n
      where n.gestionnaire_id = p_gestionnaire and n.type = 'transfert_humain' and n.created_at >= p_debut and n.created_at < p_fin),
    'delaiMoyenSecondes', (select round(avg(secondes)) from delais where secondes is not null),
    'delaisMesures', (select count(*) from delais where secondes is not null),
    'parCanal', coalesce((select jsonb_object_agg(canal, n) from (select canal, count(*) as n from msg where direction = 'entrant' group by canal) x), '{}'::jsonb),
    'parJour', coalesce((select jsonb_object_agg(jour, n) from jours), '{}'::jsonb)
  ),
  'rendezVous', jsonb_build_object(
    'prisAssistant', (select count(*) from rdv where source = 'assistant' and created_at >= p_debut and created_at < p_fin),
    'crees', (select count(*) from rdv where source = 'dashboard' and created_at >= p_debut and created_at < p_fin),
    'deplaces', (select count(*) from rdv where deplace_le >= p_debut and deplace_le < p_fin),
    'annules', (select count(*) from rdv where annule_le >= p_debut and annule_le < p_fin)
  ),
  'campagnes', jsonb_build_object(
    'envoyes', (select count(*) from envois),
    'distribues', (select count(*) from envois where livre_le is not null or lu_le is not null or statut in ('livre', 'lu', 'repondu')),
    'lus', (select count(*) from envois where lu_le is not null or statut in ('lu', 'repondu')),
    'reponses', (select count(*) from envois where repondu_le is not null or statut = 'repondu'),
    'echecs', (select count(*) from envois where statut = 'echec'),
    'credits', coalesce((select sum(credits) from envois), 0),
    'couts', coalesce((select jsonb_object_agg(coalesce(devise, 'USD'), round(montant::numeric, 2)) from couts), '{}'::jsonb)
  ),
  'publications', jsonb_build_object(
    'parReseau', coalesce((select jsonb_object_agg(reseau, n) from (select reseau, count(*) as n from versions group by reseau) x), '{}'::jsonb),
    'avecStatistiques', (select count(*) from versions where vues is not null or reactions is not null or commentaires is not null or partages is not null),
    'vues', (select sum(vues) from versions),
    'reactions', (select sum(reactions) from versions),
    'commentaires', (select sum(commentaires) from versions),
    'partages', (select sum(partages) from versions),
    'meilleures', coalesce((select jsonb_agg(t) from (
      select publication_id as "publicationId", reseau, titre, publie_le as "publieLe", lien_publie as lien,
        vues, reactions, commentaires, partages
      from versions
      where vues is not null or reactions is not null or commentaires is not null or partages is not null
      order by coalesce(vues, 0) + 10 * (coalesce(reactions, 0) + coalesce(commentaires, 0) + coalesce(partages, 0)) desc
      limit 5) t), '[]'::jsonb)
  ),
  'credits', coalesce((select jsonb_object_agg(module, consommes) from credits where consommes <> 0), '{}'::jsonb)
);
$$;

revoke execute on function public.statistiques_tableau(uuid, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.statistiques_tableau(uuid, timestamptz, timestamptz, text) to service_role;
