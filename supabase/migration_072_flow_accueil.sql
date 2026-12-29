-- Migration 072 : écran d'accueil du menu WhatsApp (Flow v7) figé à la publication.
-- restaurant_flows reste réservée au serveur (RLS sans policy, aucun GRANT
-- client) : seule une colonne est ajoutée.
-- accueil = catégories du restaurant affichées sur le premier écran du Flow
-- publié ({ categories: text[], formules, dernieres, tutoiement }) ; comparée
-- au menu actuel pour proposer de republier (Réglages → Expérience).
alter table public.restaurant_flows
  add column if not exists accueil jsonb;
