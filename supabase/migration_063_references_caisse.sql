-- Migration 063 : « Référence caisse » facultative des plats et formules d'un
-- menu géré dans AkilAI (établissement relié à HubRise). Renvoyée comme ref
-- (sku_ref) dans les commandes envoyées à la caisse ; les options gardent la
-- leur dans restaurant_groupes_options.options[].ref (jsonb, déjà existant).
-- Les colonnes sont lisibles par le client comme le reste de ses lignes
-- (GRANT SELECT de la table, migration 044) ; écritures serveur seulement.

alter table public.restaurant_produits add column if not exists ref_caisse text check (ref_caisse is null or char_length(ref_caisse) between 1 and 100);
alter table public.restaurant_formules add column if not exists ref_caisse text check (ref_caisse is null or char_length(ref_caisse) between 1 and 100);
