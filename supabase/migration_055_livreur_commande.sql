-- ============================================================================
-- Migration 055 : livreur saisi par le restaurant (test réel du 23/12 à 15:02)
-- Quand l'établissement livre lui-même, son prénom et/ou son numéro
-- (facultatifs, saisis sur la carte de la commande) sont donnés au client
-- dans le message « en route ». Jamais pour une course Uber Direct ou Stuart
-- (le prestataire donne son livreur, sans téléphone).
-- Pas de nouvelle table : la RLS et les GRANT de restaurant_commandes
-- s'appliquent (lecture de ses lignes par le client, écritures serveur).
-- ============================================================================

alter table public.restaurant_commandes
  add column if not exists livreur_nom text,
  add column if not exists livreur_telephone text;

alter table public.restaurant_commandes
  drop constraint if exists restaurant_commandes_livreur_nom_longueur;
alter table public.restaurant_commandes
  add constraint restaurant_commandes_livreur_nom_longueur check (livreur_nom is null or char_length(livreur_nom) <= 40);

alter table public.restaurant_commandes
  drop constraint if exists restaurant_commandes_livreur_telephone_longueur;
alter table public.restaurant_commandes
  add constraint restaurant_commandes_livreur_telephone_longueur check (livreur_telephone is null or char_length(livreur_telephone) <= 20);
