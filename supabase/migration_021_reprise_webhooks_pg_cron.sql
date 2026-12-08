-- =============================================================================
-- Migration 021 : reprise automatique des webhooks (pg_cron + pg_net)
-- Appliquée sur la prod (projet « Akilai », ref yzcrpwbnpgkyadnspvuo) le 8 décembre 2026.
--
-- Pourquoi pg_cron plutôt qu'un cron Vercel : le forfait de l'équipe Vercel
-- n'est pas lisible depuis l'API et, en Hobby, un cron Vercel ne tourne
-- qu'une fois par jour. pg_cron tourne toutes les 2 minutes quel que soit le
-- forfait Vercel, et n'appelle l'application QUE s'il y a des événements à
-- reprendre (aucun appel inutile).
--
-- Secret : généré aléatoirement DANS la base (Vault), jamais écrit dans le
-- dépôt ni dans une variable d'environnement. pg_cron l'envoie en
-- « Authorization: Bearer … » à /api/whatsapp/reprise, qui le vérifie via
-- verifier_secret_reprise_webhooks() (service_role uniquement).
--
-- Purge quotidienne : les événements traités (ou définitivement en échec)
-- de plus de 30 jours sont supprimés (minimisation des données personnelles
-- contenues dans les charges utiles).
-- =============================================================================

create extension if not exists pg_cron with schema pg_catalog;
-- pg_net dans le schéma « extensions » (ses fonctions restent dans « net ») :
-- installé d'abord dans public, corrigé le même jour (advisor « extension_in_public »).
create extension if not exists pg_net with schema extensions;

-- Secret partagé pg_cron -> application (créé une seule fois).
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'reprise_webhooks_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'reprise_webhooks_secret',
      'Secret partagé entre pg_cron et /api/whatsapp/reprise (ne jamais exporter).'
    );
  end if;
end $$;

create or replace function public.verifier_secret_reprise_webhooks(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(length(p_secret), 0) >= 32 and exists (
    select 1
      from vault.decrypted_secrets
     where name = 'reprise_webhooks_secret'
       and decrypted_secret = p_secret
  );
$$;

revoke execute on function public.verifier_secret_reprise_webhooks(text) from public, anon, authenticated;
grant execute on function public.verifier_secret_reprise_webhooks(text) to service_role;

-- Tâches planifiées (recréées à l'identique si la migration est rejouée).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'akilai-reprise-webhooks') then
    perform cron.unschedule('akilai-reprise-webhooks');
  end if;
  if exists (select 1 from cron.job where jobname = 'akilai-purge-webhooks') then
    perform cron.unschedule('akilai-purge-webhooks');
  end if;
end $$;

select cron.schedule(
  'akilai-reprise-webhooks',
  '*/2 * * * *',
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
  where s.name = 'reprise_webhooks_secret'
    and exists (select 1 from public.evenements_webhook_a_reprendre(1));
  $job$
);

select cron.schedule(
  'akilai-purge-webhooks',
  '17 3 * * *',
  $job$
  delete from public.webhook_events
   where (statut = 'traite' and traite_le < now() - interval '30 days')
      or (statut = 'echec' and tentatives >= 3 and mis_a_jour_le < now() - interval '30 days');
  $job$
);
