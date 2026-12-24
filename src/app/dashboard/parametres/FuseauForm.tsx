"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { SelecteurFuseau, useFuseauAppareil } from "@/components/SelecteurFuseau";
import { fuseauProposeCompte } from "@/lib/fuseaux-iana";

// Fuseau horaire du compte (liste complète IANA, migration 067) : agenda,
// campagnes programmées, rappels, publications et statistiques générales.
// Proposé d'après le pays du compte (Profil de l'entreprise), sinon son
// téléphone, sinon le navigateur.
export function FuseauForm({ fuseauInitial, pays, telephone }: { fuseauInitial: string; pays: string | null; telephone: string | null }) {
  const router = useRouter();
  const [fuseau, setFuseau] = useState(fuseauInitial);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const navigateur = useFuseauAppareil();
  const propose = fuseauProposeCompte({ pays, telephone, navigateur });

  async function changer(valeur: string) {
    setFuseau(valeur);
    setMessage(null);
    const r = await ecrireDashboard("parametres.setFuseau", { fuseau: valeur });
    if (!r.ok) {
      setMessage({ ok: false, texte: r.error });
      setFuseau(fuseauInitial);
      return;
    }
    setMessage({ ok: true, texte: "Fuseau horaire enregistré." });
    router.refresh();
  }

  return (
    <div className="max-w-xl space-y-2">
      <SelecteurFuseau valeur={fuseau} propose={propose} onChange={changer} origine={pays ? "votre pays" : "votre appareil"} />
      <p className="text-xs text-texte-secondaire">
        Un établissement du module Restaurant garde son propre fuseau (Restaurant → Réglages), comme ses rendez-vous et leurs rappels.
      </p>
      {message && <p className={`text-sm ${message.ok ? "text-succes" : "text-erreur"}`}>{message.texte}</p>}
    </div>
  );
}
