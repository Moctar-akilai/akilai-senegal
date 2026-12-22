-- ============================================================================
-- Migration 041 : contacts, segments et campagnes (refonte, étape 6)
--
-- 1. Étiquettes propres au contact (contacts.etiquettes) : posées depuis le
--    tableau des contacts (actions groupées) ou la fiche ; les segments
--    retiennent un contact si l'étiquette est sur sa fiche OU sur une de ses
--    conversations (étiquettes existantes de la boîte de réception).
-- 2. Segments statiques : segments_contacts.type (« dynamique » = conditions
--    recalculées à chaque usage, « statique » = liste de contacts choisie à la
--    main) et table segments_membres. La règle d'accord et de STOP reste
--    appliquée à l'envoi, quel que soit le type.
-- 3. Historique de l'accord marketing WhatsApp : historique_consentement,
--    alimenté par un déclencheur sur contacts (toutes les sources : fiche,
--    import, STOP/START, conversation), plus une ligne de départ par contact
--    dont l'accord est déjà connu.
-- 4. Crédits : module « ia » (audience décrite en langage naturel) et son
--    tarif de départ, modifiable dans /admin/credits.
--
-- Lecture de ses lignes par le client ; écritures par le serveur seulement.
-- ============================================================================

-- 1. Étiquettes du contact ----------------------------------------------------
alter table public.contacts
  add column if not exists etiquettes text[] not null default '{}';

alter table public.contacts drop constraint if exists contacts_etiquettes_check;
alter table public.contacts
  add constraint contacts_etiquettes_check check (cardinality(etiquettes) <= 20);

create index if not exists contacts_etiquettes_idx on public.contacts using gin (etiquettes);

-- 2. Segments statiques ---------------------------------------------------------
alter table public.segments_contacts
  add column if not exists type text not null default 'dynamique';
alter table public.segments_contacts drop constraint if exists segments_contacts_type_check;
alter table public.segments_contacts
  add constraint segments_contacts_type_check check (type in ('dynamique', 'statique'));

-- Description saisie en langage naturel (« Décrire votre audience »), gardée
-- pour mémoire ; les conditions enregistrées restent la seule règle appliquée.
alter table public.segments_contacts
  add column if not exists description text;
alter table public.segments_contacts drop constraint if exists segments_contacts_description_check;
alter table public.segments_contacts
  add constraint segments_contacts_description_check check (description is null or char_length(description) <= 500);

create table if not exists public.segments_membres (
  segment_id uuid not null references public.segments_contacts(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  ajoute_le timestamptz not null default now(),
  primary key (segment_id, contact_id)
);

comment on table public.segments_membres is 'Contacts d''un segment statique (liste choisie à la main).';

create index if not exists segments_membres_contact_idx on public.segments_membres (contact_id);
create index if not exists segments_membres_gestionnaire_idx on public.segments_membres (gestionnaire_id, segment_id);

alter table public.segments_membres enable row level security;

drop policy if exists "segments_membres lecture du gestionnaire" on public.segments_membres;
create policy "segments_membres lecture du gestionnaire" on public.segments_membres
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

revoke all on public.segments_membres from anon, authenticated;
grant select on public.segments_membres to authenticated;
grant select, insert, update, delete on public.segments_membres to service_role;

-- 3. Historique de l'accord marketing -------------------------------------------
create table if not exists public.historique_consentement (
  id uuid primary key default gen_random_uuid(),
  gestionnaire_id uuid not null references public.profils(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  ancien text check (ancien is null or ancien in ('oui', 'non', 'inconnu')),
  nouveau text not null check (nouveau in ('oui', 'non', 'inconnu')),
  source text,
  preuve text check (preuve is null or char_length(preuve) <= 500),
  created_at timestamptz not null default now()
);

comment on table public.historique_consentement is 'Changements de l''accord marketing WhatsApp d''un contact (déclencheur sur contacts).';

create index if not exists historique_consentement_contact_idx on public.historique_consentement (contact_id, created_at desc);

alter table public.historique_consentement enable row level security;

drop policy if exists "historique_consentement lecture du gestionnaire" on public.historique_consentement;
create policy "historique_consentement lecture du gestionnaire" on public.historique_consentement
  for select to authenticated using (gestionnaire_id = (select auth.uid()));

revoke all on public.historique_consentement from anon, authenticated;
grant select on public.historique_consentement to authenticated;
grant select, insert, delete on public.historique_consentement to service_role;

create or replace function public.journaliser_consentement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.consentement_marketing, 'inconnu') <> 'inconnu' then
      insert into public.historique_consentement (gestionnaire_id, contact_id, ancien, nouveau, source, preuve, created_at)
      values (new.gestionnaire_id, new.id, null, new.consentement_marketing, new.consentement_source, new.consentement_preuve,
              coalesce(new.consentement_le, now()));
    end if;
  elsif coalesce(new.consentement_marketing, 'inconnu') is distinct from coalesce(old.consentement_marketing, 'inconnu')
     or new.consentement_le is distinct from old.consentement_le then
    insert into public.historique_consentement (gestionnaire_id, contact_id, ancien, nouveau, source, preuve, created_at)
    values (new.gestionnaire_id, new.id, coalesce(old.consentement_marketing, 'inconnu'), coalesce(new.consentement_marketing, 'inconnu'),
            new.consentement_source, new.consentement_preuve, coalesce(new.consentement_le, now()));
  end if;
  return new;
end;
$$;

revoke execute on function public.journaliser_consentement() from public, anon, authenticated;

drop trigger if exists contacts_journaliser_consentement on public.contacts;
create trigger contacts_journaliser_consentement
  after insert or update of consentement_marketing, consentement_le on public.contacts
  for each row execute function public.journaliser_consentement();

-- Ligne de départ pour les accords déjà connus (une seule fois).
insert into public.historique_consentement (gestionnaire_id, contact_id, ancien, nouveau, source, preuve, created_at)
select c.gestionnaire_id, c.id, null, c.consentement_marketing, c.consentement_source, c.consentement_preuve, coalesce(c.consentement_le, now())
from public.contacts c
where coalesce(c.consentement_marketing, 'inconnu') <> 'inconnu'
  and not exists (select 1 from public.historique_consentement h where h.contact_id = c.id);

-- 4. Crédits : module « ia » et tarif de départ -----------------------------------
alter table public.mouvements_credits drop constraint if exists mouvements_credits_module_check;
alter table public.mouvements_credits
  add constraint mouvements_credits_module_check
  check (module in ('whatsapp_modele', 'campagne', 'rappel_rendez_vous', 'manuel', 'autre', 'ia'));

insert into public.tarifs_credits (action, categorie, pays, credits, cout_fournisseur_estime, devise, libelle, actif)
select 'ia_segment', null, '*', 1, 0.002, 'USD', 'Audience décrite en langage naturel (IA)', true
where not exists (select 1 from public.tarifs_credits where action = 'ia_segment');
