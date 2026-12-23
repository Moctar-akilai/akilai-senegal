-- Migration 058 : résumé client après chaque conversation terminée.
--
-- Une conversation est « terminée » quand aucun message n'y est passé depuis
-- 2 h. Le job de reprise (/api/whatsapp/reprise) génère alors, avec
-- gpt-4o-mini, un résumé de 2 lignes au plus des informations utiles pour la
-- suite, gardé dans contacts.memoire.resume ({ texte, le, source ia |
-- entreprise }) : il remplace le précédent, est modifiable par l'entreprise
-- sur la fiche du contact et effacé par « oublie mes informations ».
-- Le contact appartient à un seul compte (gestionnaire_id) : rien n'est
-- partagé entre deux comptes, même pour un même numéro.

alter table public.conversations
  add column if not exists resume_le timestamptz,
  add column if not exists resume_echecs smallint not null default 0;

create index if not exists conversations_a_resumer_idx
  on public.conversations (dernier_message_le)
  where publication_id is null and dernier_entrant_le is not null;

-- Conversations à résumer : dernier message il y a plus de 2 h (et moins de
-- 3 jours : pas de rattrapage de l'historique), nouveaux messages depuis le
-- dernier résumé, au plus 3 échecs. Commentaires publics exclus.
create or replace function public.conversations_a_resumer(p_limite integer)
returns setof uuid
language sql
stable
security definer
set search_path to ''
as $$
  select v.id
    from public.conversations v
   where v.publication_id is null
     and v.dernier_entrant_le is not null
     and v.dernier_message_le < now() - interval '2 hours'
     and v.dernier_message_le > now() - interval '3 days'
     and (v.resume_le is null or v.resume_le < v.dernier_message_le)
     and v.resume_echecs < 3
   order by v.dernier_message_le
   limit greatest(1, least(p_limite, 50));
$$;
revoke execute on function public.conversations_a_resumer(integer) from public, anon, authenticated;
grant execute on function public.conversations_a_resumer(integer) to service_role;

-- Le job de reprise passe aussi quand une conversation est à résumer.
create or replace function public.travail_whatsapp_en_attente()
returns boolean
language sql
stable
set search_path to ''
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
      )
      or exists (select 1 from public.conversations_a_resumer(1));
$$;
