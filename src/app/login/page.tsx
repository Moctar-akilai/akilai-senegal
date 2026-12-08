"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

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
        setErreur(messageErreur(error.code, error.message));
        setChargement(false);
        return;
      }
      // Navigation complète (pas router.push) : le serveur reçoit les
      // nouveaux cookies et le cache du routeur, qui pouvait garder la
      // redirection /dashboard → /login, est ignoré.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- rechargement complet voulu (cookies neufs)
      window.location.assign("/dashboard");
    } catch {
      setErreur("Impossible de joindre le serveur. Vérifiez votre connexion internet.");
      setChargement(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-sm rounded-xl border border-neutral-200 bg-white p-8 shadow-sm">
        <h1 className="mb-1 text-xl font-semibold text-neutral-900">Connexion</h1>
        <p className="mb-6 text-sm text-neutral-500">
          AkilAI — l&apos;assistant WhatsApp de votre entreprise
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="mb-1 block text-sm font-medium text-neutral-700">
              E-mail
            </label>
            <input
              id="email"
              required
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-base outline-none focus:border-neutral-900 sm:text-sm"
            />
          </div>
          <div>
            <label htmlFor="mot-de-passe" className="mb-1 block text-sm font-medium text-neutral-700">
              Mot de passe
            </label>
            <input
              id="mot-de-passe"
              required
              type="password"
              autoComplete="current-password"
              value={motDePasse}
              onChange={(e) => setMotDePasse(e.target.value)}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-base outline-none focus:border-neutral-900 sm:text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={chargement}
            aria-busy={chargement}
            className="w-full rounded-md bg-neutral-900 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
          >
            {chargement ? "Connexion…" : "Se connecter"}
          </button>

          <p role="alert" aria-live="polite" className="min-h-5 text-sm text-red-600">
            {erreur}
          </p>
        </form>
      </div>
    </div>
  );
}
