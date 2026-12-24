-- Migration 067 : fuseau du compte ouvert à la liste complète IANA,
-- pays du compte, fuseau demandé au démarrage, rendez-vous liés à un
-- établissement.
-- Aucune nouvelle table : les tables gardent leurs GRANT et policies.

-- 1. Fuseau du compte (et des publications) : tout fuseau IANA, validé côté
-- serveur par Intl ; la base ne garde qu'un contrôle de forme.
alter table public.parametres_compte drop constraint if exists parametres_compte_fuseau_horaire_check;
alter table public.parametres_compte
  add constraint parametres_compte_fuseau_horaire_format
  check (fuseau_horaire is null or (char_length(fuseau_horaire) between 1 and 64 and fuseau_horaire ~ '^[A-Za-z0-9_+/-]+$'));
alter table public.publications drop constraint if exists publications_fuseau_horaire_check;
alter table public.publications
  add constraint publications_fuseau_horaire_format
  check (fuseau_horaire is null or (char_length(fuseau_horaire) between 1 and 64 and fuseau_horaire ~ '^[A-Za-z0-9_+/-]+$'));

-- 2. Fuseau confirmé par le client (questionnaire d'accueil, Mon compte) :
-- tant qu'il ne l'est pas, le démarrage guidé le demande.
alter table public.parametres_compte add column if not exists fuseau_confirme_le timestamptz;
update public.parametres_compte set fuseau_confirme_le = now()
 where gestionnaire_id = '26e63c82-5b7b-427d-99d2-c1ee71656dd1';

-- 3. Pays du compte (code ISO 3166-1 alpha-2), base du fuseau proposé.
alter table public.profils_entreprise add column if not exists pays text
  check (pays is null or pays ~ '^[A-Z]{2}$');

-- 4. Rendez-vous lié à un établissement (pris sur le numéro WhatsApp d'un
-- établissement ou choisi dans l'Agenda) : son heure et son rappel suivent le
-- fuseau de l'établissement.
alter table public.rendez_vous add column if not exists etablissement_id uuid
  references public.restaurant_etablissements(id) on delete set null;
create index if not exists rendez_vous_etablissement_idx on public.rendez_vous (etablissement_id) where etablissement_id is not null;
