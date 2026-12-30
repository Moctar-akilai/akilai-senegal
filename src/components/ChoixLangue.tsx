"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Languages } from "lucide-react";
import { COOKIE_LANGUE, LANGUES, type Langue } from "@/lib/i18n/langue";
import { useLangue, useT } from "@/lib/i18n/contexte";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";

// Cookie de l'appareil (pages sans session : connexion).
function memoriserSurAppareil(l: Langue) {
  document.cookie = `${COOKIE_LANGUE}=${l}; path=/; max-age=31536000; samesite=lax`;
}

// Sélecteur Français / English. Connecté : préférence enregistrée sur le
// compte de la personne ; page de connexion : cookie de l'appareil.
export function ChoixLangue({ enregistrer, className = "" }: { enregistrer: boolean; className?: string }) {
  const langue = useLangue();
  const t = useT();
  const router = useRouter();
  const [enCours, setEnCours] = useState(false);

  async function choisir(l: Langue) {
    if (l === langue || enCours) return;
    setEnCours(true);
    memoriserSurAppareil(l);
    if (enregistrer) await ecrireDashboard("compte.setLangue", { langue: l });
    router.refresh();
    setEnCours(false);
  }

  return (
    <div role="group" aria-label={t("Langue")} className={`flex items-center gap-1 ${className}`}>
      <Languages className="h-4 w-4 shrink-0 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" />
      {LANGUES.map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          aria-pressed={l.code === langue}
          disabled={enCours}
          onClick={() => choisir(l.code)}
          className={`h-8 rounded-md px-2 text-xs transition-colors ${
            l.code === langue ? "bg-bleu-pale font-medium text-encre" : "text-texte-secondaire hover:bg-brume hover:text-encre"
          }`}
        >
          {l.libelle}
        </button>
      ))}
    </div>
  );
}
