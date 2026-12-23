-- Migration 057 : mémoire client (nom, adresse habituelle, préférences,
-- oubli à la demande du client). Réutilisable par tous les modules.
--
-- contacts.memoire (jsonb) :
--   adresse      : dernière adresse de livraison confirmée (texte, code postal,
--                  ville, quartier, coordonnées, enregistree_le) ;
--   preferences  : [{ texte, type: allergie | preference, le }] dites par le
--                  client (10 au plus) ;
--   nom_source   : profil_whatsapp | client ;
--   oubli_le     : date de la dernière demande « oublie mes informations » :
--                  les commandes antérieures ne servent plus de commande
--                  habituelle (elles restent pour l'entreprise).
-- La colonne est lue par le client avec le reste de la ligne (policy
-- existante, SELECT de ses lignes) ; écritures serveur seulement (aucun
-- droit d'écriture du navigateur depuis la migration 019).

alter table public.contacts
  add column if not exists memoire jsonb not null default '{}'::jsonb;

alter table public.contacts
  drop constraint if exists contacts_memoire_objet;
alter table public.contacts
  add constraint contacts_memoire_objet check (jsonb_typeof(memoire) = 'object');

-- Panier : prénom demandé une seule fois, adresse habituelle refusée pour
-- cette commande (« Autre adresse »). Table serveur seulement (inchangé).
alter table public.restaurant_paniers
  add column if not exists nom_demande_le timestamptz,
  add column if not exists adresse_habituelle_refusee boolean not null default false;
