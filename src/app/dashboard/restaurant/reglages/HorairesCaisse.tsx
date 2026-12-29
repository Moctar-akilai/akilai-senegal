"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, EnTeteCarte, notifier, Pastille } from "@/components/ui";
import { formaterDateHeure } from "@/lib/fuseau";
import { JOURS_HUBRISE, type InfosLocationHubrise } from "@/lib/restaurant/hubrise/hubrise-commun";

const NOMS = ["Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam.", "Dim."];
const ACCEPTATION: Record<InfosLocationHubrise["order_acceptance"]["mode"], { ton: "succes" | "attention" | "erreur"; texte: string }> = {
  normal: { ton: "succes", texte: "Commandes acceptées" },
  busy: { ton: "attention", texte: "Affluence : délai allongé" },
  paused: { ton: "erreur", texte: "Commandes en pause" },
};

// Restaurant → Réglages → Connexions : horaires d'ouverture, temps de
// préparation et pause lus dans HubRise (migration 073). AkilAI ne les écrit
// jamais chez HubRise : la caisse reste la référence.
export function HorairesCaisse({
  etablissementId,
  actif,
  infos,
  lueLe,
  erreur,
  fuseau,
}: {
  etablissementId: string;
  actif: boolean;
  infos: InfosLocationHubrise | null;
  lueLe: string | null;
  erreur: string | null;
  fuseau: string;
}) {
  const router = useRouter();
  const [occupe, setOccupe] = useState<string | null>(null);
  const [avertissements, setAvertissements] = useState<string[]>([]);

  async function action(nom: string, payload: Record<string, unknown>, succes: string) {
    setOccupe(nom);
    const r = await ecrireDashboard<{ avertissements?: string[] }>(nom, { etablissementId, ...payload });
    setOccupe(null);
    if (!r.ok) return void notifier.erreur(r.error);
    setAvertissements(r.data?.avertissements ?? []);
    notifier.succes(succes);
    router.refresh();
  }

  const acceptation = infos ? ACCEPTATION[infos.order_acceptance.mode] : null;
  return (
    <Carte>
      <EnTeteCarte
        titre="Horaires et temps de préparation"
        description="Lus dans votre caisse via HubRise. Vous pouvez les appliquer à cet établissement : les commandes WhatsApp suivent alors les horaires, le temps de préparation et la pause de la caisse."
      />
      <div className="space-y-4">
        {infos ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {acceptation && <Pastille ton={acceptation.ton}>{acceptation.texte}</Pastille>}
              <span className="text-encre">
                Préparation : <span className="font-medium">{infos.preparation_time != null ? `${infos.preparation_time} min` : "non renseignée"}</span>
                {infos.order_acceptance.extra_preparation_time > 0 && ` + ${infos.order_acceptance.extra_preparation_time} min`}
              </span>
            </div>
            {infos.opening_hours ? (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                {JOURS_HUBRISE.map((j, i) => (
                  <div key={j} className="flex min-w-0 gap-2">
                    <dt className="w-10 shrink-0 text-texte-secondaire">{NOMS[i]}</dt>
                    <dd className="min-w-0 truncate text-encre">{(infos.opening_hours?.[j] ?? []).map((p) => `${p.from}-${p.to}`).join(", ") || "Fermé"}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-sm text-texte-secondaire">Aucun horaire d&apos;ouverture n&apos;est renseigné dans HubRise pour ce point de vente.</p>
            )}
            <p className="text-xs text-texte-secondaire">Lu le {lueLe ? formaterDateHeure(lueLe, fuseau) : "—"}, puis à chaque modification dans HubRise.</p>
          </div>
        ) : (
          <p className="text-sm text-texte-secondaire">Pas encore lu : touchez « Relire depuis HubRise ».</p>
        )}
        {erreur && <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">{erreur}</p>}
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-encre"
            checked={actif}
            disabled={occupe !== null}
            onChange={(e) =>
              action("restaurant.hubrise.horairesCaisse", { actif: e.target.checked }, e.target.checked ? "Horaires de la caisse appliqués" : "Horaires gérés dans AkilAI")
            }
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-encre">Suivre les horaires de la caisse</span>
            <span className="block text-xs text-texte-secondaire">
              Remplace les horaires de commande et le temps de préparation de cet établissement par ceux de HubRise (supplément d&apos;affluence compris), et met les commandes en pause quand la caisse est en pause. Une modification faite dans AkilAI sera remplacée à la prochaine mise à jour de la caisse.
            </span>
          </span>
        </label>
        {avertissements.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-xs text-texte-secondaire">
            {avertissements.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        )}
        <Bouton
          variante="secondaire"
          icone={<RefreshCw className={`h-4 w-4 ${occupe === "restaurant.hubrise.relireLocation" ? "animate-spin" : ""}`} aria-hidden />}
          disabled={occupe !== null}
          onClick={() => action("restaurant.hubrise.relireLocation", {}, "Horaires relus depuis HubRise")}
        >
          Relire depuis HubRise
        </Bouton>
      </div>
    </Carte>
  );
}
