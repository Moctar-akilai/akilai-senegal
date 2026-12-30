"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Bouton, Champ, Logo } from "@/components/ui";
import { useT } from "@/lib/i18n/contexte";
import { ChoixLangue } from "@/components/ChoixLangue";

// Traduit les erreurs Supabase Auth les plus courantes.
function messageErreur(code: string | undefined, message: string) {
  switch (code) {
    case "invalid_credentials":
      return "E-mail ou mot de passe incorrect.";
    case "email_not_confirmed":
      return "Adresse e-mail non confirmée : vérifiez votre boîte de réception.";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return "Trop de tentatives. Patientez quelques minutes puis réessayez.";
    case "user_banned":
      return "Ce compte est suspendu. Contactez le support AkilAI.";
    default:
      return /invalid login credentials/i.test(message)
        ? "E-mail ou mot de passe incorrect."
        : "Connexion impossible pour le moment. Réessayez.";
  }
}

export default function LoginPage() {
  const t = useT();
  const [email, setEmail] = useState("");
  const [motDePasse, setMotDePasse] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (chargement) return;
    setErreur(null);
    setChargement(true);

    try {
      const supabase = createClient();
      // Efface d'abord une éventuelle session locale périmée (par ex. après
      // un changement de mot de passe) : sans ça, d'anciens cookies de
      // session pouvaient survivre et bloquer la redirection.
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);

      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password: motDePasse,
      });
      if (error) {
        setErreur(t(messageErreur(error.code, error.message)));
        setChargement(false);
        return;
      }
      // Navigation complète (pas router.push) : le serveur reçoit les
      // nouveaux cookies et le cache du routeur, qui pouvait garder la
      // redirection /dashboard → /login, est ignoré.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- rechargement complet voulu (cookies neufs)
      window.location.assign("/dashboard");
    } catch {
      setErreur(t("Impossible de joindre le serveur. Vérifiez votre connexion internet."));
      setChargement(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-brume px-4 py-10">
      {/* Zone de protection du logo : marge libre au moins égale à la hauteur du « k ». */}
      <div className="mb-8 p-3">
        <Logo variante="logo" hauteur={40} />
      </div>
      <div className="w-full max-w-sm rounded-lg border border-bordure bg-carte p-6 shadow-[var(--shadow-carte)] sm:p-8">
        <h1 className="mb-1 font-display text-2xl font-semibold text-encre">{t("Connexion")}</h1>
        <p className="mb-6 text-sm text-texte-secondaire">{t("L'assistant IA qui répond aux clients de votre entreprise.")}</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Champ
            id="email"
            label={t("E-mail")}
            required
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Champ
            id="mot-de-passe"
            label={t("Mot de passe")}
            required
            type="password"
            autoComplete="current-password"
            value={motDePasse}
            onChange={(e) => setMotDePasse(e.target.value)}
          />

          <Bouton type="submit" disabled={chargement} aria-busy={chargement} className="w-full">
            {chargement ? t("Connexion…") : t("Se connecter")}
          </Bouton>

          <p role="alert" aria-live="polite" className="min-h-5 text-sm text-erreur">
            {erreur}
          </p>
        </form>
      </div>
      <ChoixLangue enregistrer={false} className="mt-6" />
    </div>
  );
}
