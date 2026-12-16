// Fichier de vérification de propriété d'un préfixe d'URL chez TikTok
// (portail développeurs, « URL properties ») : TikTok fournit un fichier
// (nom + contenu) à servir à la racine du préfixe vérifié,
// https://app.akilai.sn/api/publication/media/. Nom et contenu viennent des
// variables d'environnement (rien en dur, rien de secret).
export function fichierVerificationTiktok(nomDemande: string): string | null {
  const nom = process.env.TIKTOK_URL_VERIFICATION_FICHIER?.trim();
  const contenu = process.env.TIKTOK_URL_VERIFICATION_CONTENU;
  if (!nom || contenu === undefined) return null;
  // Nom simple seulement (ex. tiktokXXXX.txt), comparé exactement.
  if (!/^[\w.-]{1,200}$/.test(nom) || nomDemande !== nom) return null;
  return contenu.trim();
}
