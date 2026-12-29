-- Migration 074 : motif de refus typé, remboursement automatique.
-- Test HubRise avec OrderLine du 29/12 (commande #020) : le client reçoit un
-- message de refus qui dépend du motif (affluence, rupture d'un produit,
-- fermeture, autre), et une commande payée en ligne puis refusée ou annulée
-- est remboursée automatiquement quand le fournisseur le permet.

alter table public.restaurant_commandes
  add column if not exists motif_refus_type text,
  add column if not exists motif_refus_produit text,
  add column if not exists remboursement jsonb;

alter table public.restaurant_commandes
  drop constraint if exists restaurant_commandes_motif_refus_type_check,
  add constraint restaurant_commandes_motif_refus_type_check
    check (motif_refus_type is null or motif_refus_type in ('affluence', 'rupture', 'fermeture', 'libre')),
  drop constraint if exists restaurant_commandes_motif_refus_produit_check,
  add constraint restaurant_commandes_motif_refus_produit_check
    check (motif_refus_produit is null or char_length(motif_refus_produit) <= 120),
  drop constraint if exists restaurant_commandes_remboursement_check,
  add constraint restaurant_commandes_remboursement_check
    check (remboursement is null or jsonb_typeof(remboursement) = 'object');

comment on column public.restaurant_commandes.motif_refus_type is 'Type du motif de refus : affluence, rupture (motif_refus_produit), fermeture, libre. Choisit le message envoyé au client.';
comment on column public.restaurant_commandes.remboursement is 'Remboursement automatique : { automatique, le, reference } ou { automatique: false, le, erreur }.';
