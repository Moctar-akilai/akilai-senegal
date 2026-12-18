// ============================================================================
// Adresse publique de l'application (domaine vérifié akilai.sn), seule base
// des URL de retour OAuth (Google Agenda, YouTube, LinkedIn, TikTok, Meta) et
// des liens envoyés par e-mail. Réglée par APP_URL (Vercel) ; aucune URL
// vercel.app dans le code. Les fournisseurs n'acceptent que les URL de retour
// déclarées chez eux : https://app.akilai.sn/... doit y être enregistrée.
// Sans dépendance serveur.
// ============================================================================

export const URL_APPLICATION_PAR_DEFAUT = "https://app.akilai.sn";

export function urlApplication(): string {
  const brute = process.env.APP_URL?.trim();
  return (brute || URL_APPLICATION_PAR_DEFAUT).replace(/\/+$/, "");
}

// Développement local : retour sur le serveur local (http://localhost:3000…).
export function urlRetourOAuth(chemin: string, origine?: string): string {
  const base = origine && /^http:\/\/localhost(:\d+)?$/.test(origine) ? origine : urlApplication();
  return `${base}${chemin.startsWith("/") ? chemin : `/${chemin}`}`;
}
