-- Migration 066 : fuseau horaire par établissement (module Restaurant).
-- Toutes les heures d'un établissement (messages au client, écran Commandes,
-- horaires et créneaux, pause, tâches automatiques, statistiques par jour,
-- HubRise, Uber Direct, Stuart) sont calculées dans ce fuseau IANA, heure
-- d'été comprise. Validé côté serveur par Intl (liste complète IANA).
-- Les établissements existants reprennent le fuseau du compte ; aucun
-- nouveau droit (la table garde ses GRANT et policies).
alter table public.restaurant_etablissements
  add column if not exists fuseau_horaire text;

update public.restaurant_etablissements e
   set fuseau_horaire = coalesce(p.fuseau_horaire, 'Africa/Dakar')
  from public.parametres_compte p
 where p.gestionnaire_id = e.gestionnaire_id
   and e.fuseau_horaire is null;

update public.restaurant_etablissements set fuseau_horaire = 'Africa/Dakar' where fuseau_horaire is null;

alter table public.restaurant_etablissements
  alter column fuseau_horaire set default 'Africa/Dakar',
  alter column fuseau_horaire set not null,
  add constraint restaurant_etablissements_fuseau_format
    check (char_length(fuseau_horaire) between 1 and 64 and fuseau_horaire ~ '^[A-Za-z0-9_+/-]+$');

-- Établissement de test (Toulouse).
update public.restaurant_etablissements
   set fuseau_horaire = 'Europe/Paris'
 where id = '025b7c2b-be24-44d7-a12d-b8dffab9d016';
