-- ============================================================================
-- Migration 027 — Boîte de réception (phase 1b)
-- ============================================================================
-- 1. Bucket privé « medias-messages » : images et documents reçus ou envoyés
--    dans les conversations (chemin : <gestionnaire_id>/...), lecture par le
--    propriétaire seulement ; écritures par le serveur (service_role) ou par
--    une URL d'envoi signée délivrée par le serveur.
-- 2. Limites de taille et de type sur les trois buckets.
-- 3. Temps réel : conversations et messages publiés pour Supabase Realtime ;
--    chaque client ne reçoit que ses lignes (RLS « lecture du gestionnaire »).
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('medias-messages', 'medias-messages', false)
on conflict (id) do nothing;

update storage.buckets
   set file_size_limit = 16 * 1024 * 1024,
       allowed_mime_types = array[
         'image/jpeg', 'image/png', 'image/webp', 'image/gif',
         'application/pdf',
         'application/msword',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         'application/vnd.ms-excel',
         'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         'application/vnd.ms-powerpoint',
         'application/vnd.openxmlformats-officedocument.presentationml.presentation',
         'text/plain', 'text/csv'
       ]
 where id = 'medias-messages';

update storage.buckets
   set file_size_limit = 16 * 1024 * 1024,
       allowed_mime_types = array[
         'audio/ogg', 'audio/opus', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/aac', 'audio/amr', 'audio/webm', 'audio/wav'
       ]
 where id = 'audios-whatsapp';

update storage.buckets
   set file_size_limit = 10 * 1024 * 1024,
       allowed_mime_types = array['application/pdf']
 where id = 'factures';

drop policy if exists "lecture des medias par leur propriétaire" on storage.objects;
create policy "lecture des medias par leur propriétaire" on storage.objects
  for select to authenticated
  using (bucket_id = 'medias-messages' and (select auth.uid())::text = (storage.foldername(name))[1]);

-- Temps réel (lecture seule côté client, filtrée par la RLS).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations'
  ) then
    alter publication supabase_realtime add table public.conversations;
  end if;
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;
