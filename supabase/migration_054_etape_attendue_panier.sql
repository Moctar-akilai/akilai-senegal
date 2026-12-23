-- Migration 054 : étape attendue du panier (module Restaurant).
-- Quand le serveur pose une question (mode, adresse, confirmation de
-- l'adresse, heure, paiement, confirmation…), l'étape est gardée au panier :
-- le message libre suivant est traité par le serveur pour cette étape, sans
-- l'IA. Pas de nouvelle table : les droits et la RLS de restaurant_paniers
-- (serveur seulement) s'appliquent.

alter table public.restaurant_paniers
  add column if not exists etape_attendue text,
  add column if not exists etape_posee_le timestamptz;

alter table public.restaurant_paniers
  drop constraint if exists restaurant_paniers_etape_attendue_check;
alter table public.restaurant_paniers
  add constraint restaurant_paniers_etape_attendue_check check (
    etape_attendue is null or etape_attendue in (
      'articles', 'mode', 'adresse', 'code_postal', 'quartier', 'hors_zone', 'position',
      'confirmation_adresse', 'telephone', 'minimum', 'creneau', 'sur_place_ferme',
      'paiement', 'recapitulatif', 'confirmation', 'vente'
    )
  );
