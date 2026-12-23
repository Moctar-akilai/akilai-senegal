-- Migration 065 : raison détaillée du transfert d'une réclamation (test réel
-- du 23/12 à 22:51). « Limite atteinte : 1 geste sur 30 jours, dernier code
-- MERCIXXXXX le 23/12 » ; le geste qui aurait été proposé reste dans `geste`
-- (sans code) pour que l'équipe l'accorde d'un clic. Aucun nouveau droit :
-- la table garde ses GRANT et policies (lecture de ses lignes, écritures
-- serveur).
alter table public.restaurant_reclamations
  add column if not exists motif_detail text check (motif_detail is null or char_length(motif_detail) <= 300);
