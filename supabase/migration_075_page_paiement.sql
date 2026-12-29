-- ============================================================================
-- Migration 075 : page de paiement AkilAI (checkout.akilai.fr / .sn).
-- Chaque lien de paiement reçoit un code court aléatoire (12 caractères
-- [A-Za-z0-9], ~71 bits, non devinable) : https://checkout.akilai.fr/<code>.
-- Stripe avec clé publiable : session Checkout intégrée à la page
-- (ui_mode = embedded) ; son secret client est gardé chiffré (AES-256-GCM).
-- La confirmation reste faite par le webhook ou la vérification du serveur.
-- ============================================================================

alter table public.restaurant_paiements
  add column if not exists code text,
  add column if not exists interface text not null default 'heberge',
  add column if not exists client_secret_chiffre text;

alter table public.restaurant_paiements
  drop constraint if exists restaurant_paiements_interface_check;
alter table public.restaurant_paiements
  add constraint restaurant_paiements_interface_check check (interface in ('heberge', 'integre'));
alter table public.restaurant_paiements
  drop constraint if exists restaurant_paiements_code_format;
alter table public.restaurant_paiements
  add constraint restaurant_paiements_code_format check (code is null or code ~ '^[A-Za-z0-9]{12}$');

create unique index if not exists restaurant_paiements_code_key on public.restaurant_paiements (code) where code is not null;

-- Le secret client chiffré n'est jamais lu par le navigateur : la lecture
-- client passe désormais par une liste de colonnes explicite.
revoke select on public.restaurant_paiements from authenticated;
grant select (
  id, gestionnaire_id, etablissement_id, commande_id, compte_id, fournisseur, mode_test, obligatoire,
  montant, devise, reference_externe, url, lien_tableau, statut, moyen, reference_paiement,
  payee_le, expire_le, rappel_envoye_le, derniere_verification_le, created_at, updated_at, code, interface
) on public.restaurant_paiements to authenticated;
