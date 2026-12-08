"use client";

import { useState } from "react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";

export function SecuriteForm() {
  const [motDePasse, setMotDePasse] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState<{ type: "succes" | "erreur"; texte: string } | null>(
    null
  );
  const [chargement, setChargement] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);

    if (motDePasse !== confirmation) {
      setMessage({ type: "erreur", texte: "Les mots de passe ne correspondent pas." });
      return;
    }

    setChargement(true);
    // Écriture via /api/dashboard/write (service_role côté serveur) : le
    // gestionnaire cible vient de getGestionnaireActuel(), jamais du navigateur.
    const resultat = await ecrireDashboard("compte.updatePassword", { motDePasse });

    setMessage(
      !resultat.ok
        ? { type: "erreur", texte: resultat.error }
        : { type: "succes", texte: "Mot de passe mis à jour. Vous restez connecté sur cet appareil." }
    );
    if (resultat.ok) {
      setMotDePasse("");
      setConfirmation("");
    }
    setChargement(false);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="mb-1 block text-sm font-medium text-encre">
          Nouveau mot de passe
        </label>
        <input
          required
          type="password"
          minLength={8}
          value={motDePasse}
          onChange={(e) => setMotDePasse(e.target.value)}
          className="w-full max-w-sm rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium text-encre">
          Confirmer le mot de passe
        </label>
        <input
          required
          type="password"
          minLength={8}
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          className="w-full max-w-sm rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
        />
      </div>

      {message && (
        <p className={`text-sm ${message.type === "erreur" ? "text-erreur" : "text-succes"}`}>
          {message.texte}
        </p>
      )}

      <button
        type="submit"
        disabled={chargement}
        className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-50"
      >
        {chargement ? "Enregistrement..." : "Mettre à jour le mot de passe"}
      </button>
    </form>
  );
}
