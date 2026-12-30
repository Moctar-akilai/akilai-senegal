"use client";

import Link from "next/link";
import { useT } from "@/lib/i18n/contexte";
import { useState } from "react";
import { Bouton, BoutonLien } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { notifier } from "@/lib/interface/notifications";

type Statut = "actif" | "inactif" | "erreur";

type Assistant = {
  id: string;
  nom: string;
  numeroWhatsapp: string | null;
  statut: Statut;
};

const BADGE_STYLES: Record<Statut, string> = {
  actif: "bg-succes-pastel text-succes-pastel-texte",
  inactif: "bg-bordure text-texte-secondaire",
  erreur: "bg-erreur-pastel text-erreur-pastel-texte",
};

const BADGE_LABELS: Record<Statut, string> = {
  actif: "Actif",
  inactif: "Inactif",
  erreur: "Erreur",
};

// Interrupteur Actif/Inactif (ancienne page Automatisations, même action
// `automatisation.setStatut`) ; un assistant en erreur ne se bascule pas.
function Interrupteur({ assistant }: { assistant: Assistant }) {
  const t = useT();
  const [statut, setStatut] = useState<Statut>(assistant.statut);
  const [enCours, setEnCours] = useState(false);
  const actif = statut === "actif";
  async function basculer() {
    const nouveau = actif ? "inactif" : "actif";
    setEnCours(true);
    const r = await ecrireDashboard("automatisation.setStatut", { id: assistant.id, statut: nouveau });
    setEnCours(false);
    if (r.ok) {
      setStatut(nouveau);
      notifier.succes(t(nouveau === "actif" ? "{nom} activé" : "{nom} désactivé", { nom: assistant.nom }));
    } else notifier.erreur(r.error);
  }
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE_STYLES[statut]}`}>{t(BADGE_LABELS[statut])}</span>
      <button
        type="button"
        role="switch"
        aria-checked={actif}
        aria-label={`${actif ? t("Désactiver") : t("Activer")} ${assistant.nom}`}
        title={statut === "erreur" ? t("Assistant en erreur : contactez le support") : undefined}
        disabled={enCours || statut === "erreur"}
        onClick={basculer}
        className={`relative h-6 w-11 shrink-0 rounded-full p-0 transition-colors disabled:opacity-50 ${actif ? "bg-encre" : "bg-bordure-forte"}`}
      >
        <span
          aria-hidden
          className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-carte shadow transition-transform ${actif ? "translate-x-5" : ""}`}
        />
      </button>
    </div>
  );
}

export function AssistantsListe({
  assistants,
  limiteAssistants,
  avecInterrupteur = false,
}: {
  assistants: Assistant[];
  limiteAssistants: number;
  avecInterrupteur?: boolean;
}) {
  const t = useT();
  const limiteAtteinte = assistants.length >= limiteAssistants;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-texte-secondaire">
          {t(limiteAssistants > 1 ? "{n} / {max} assistants autorisés" : "{n} / {max} assistant autorisé", { n: assistants.length, max: limiteAssistants })}
        </p>
        <div className="flex flex-col items-end gap-1">
          {limiteAtteinte ? (
            <Bouton disabled>{t("+ Nouvel assistant")}</Bouton>
          ) : (
            <BoutonLien href="/dashboard/assistants/nouveau">{t("+ Nouvel assistant")}</BoutonLien>
          )}
          {limiteAtteinte && (
            <p className="max-w-xs text-right text-xs text-texte-secondaire">
              {t("Limite atteinte — contactez le support pour en débloquer davantage.")}
            </p>
          )}
        </div>
      </div>

      {assistants.length === 0 ? (
        <div className="rounded-lg border border-dashed border-bordure p-8 text-center text-sm text-texte-secondaire">
          {t("Aucun assistant pour l'instant.")}
        </div>
      ) : (
        <div className="space-y-3">
          {avecInterrupteur && assistants.map((a) => (
            <div
              key={a.id}
              className="flex items-center justify-between gap-4 rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)]"
            >
              <Link href={`/dashboard/assistants/${a.id}`} className="min-w-0 flex-1 rounded-l-lg p-5 transition-colors hover:bg-bordure/20">
                <p className="truncate font-medium text-encre">{a.nom}</p>
                <p className="truncate text-sm text-texte-secondaire">{a.numeroWhatsapp || t("Numéro non configuré")}</p>
              </Link>
              <div className="pr-5">
                <Interrupteur assistant={a} />
              </div>
            </div>
          ))}
          {!avecInterrupteur && assistants.map((a) => (
            <Link
              key={a.id}
              href={`/dashboard/assistants/${a.id}`}
              className="flex items-center justify-between gap-4 rounded-lg border border-bordure bg-carte p-5 shadow-[var(--shadow-carte)] transition-colors hover:bg-bordure/20"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-encre">{a.nom}</p>
                <p className="truncate text-sm text-texte-secondaire">
                  {a.numeroWhatsapp || t("Numéro non configuré")}
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${BADGE_STYLES[a.statut]}`}>
                {t(BADGE_LABELS[a.statut])}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
