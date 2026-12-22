"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { CLASSES_CHAMP } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { MAX_ETIQUETTES_CONTACT, nettoyerEtiquette } from "@/lib/crm/contacts-commun";

// Étiquettes de la fiche (modifiables) et celles posées sur ses
// conversations (affichées, modifiables depuis la boîte de réception).
export function EtiquettesContact({ contactId, initiales, deConversations, connues }: { contactId: string; initiales: string[]; deConversations: string[]; connues: string[] }) {
  const router = useRouter();
  const [liste, setListe] = useState(initiales);
  const [saisie, setSaisie] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);

  async function enregistrer(nouvelle: string[]) {
    const avant = liste;
    setListe(nouvelle);
    setErreur(null);
    const r = await ecrireDashboard("contact.setEtiquettes", { id: contactId, etiquettes: nouvelle });
    if (!r.ok) {
      setListe(avant);
      setErreur(r.error);
      return;
    }
    router.refresh();
  }

  function ajouter(e: React.FormEvent) {
    e.preventDefault();
    const etiquette = nettoyerEtiquette(saisie);
    if (!etiquette) return;
    setSaisie("");
    if (liste.includes(etiquette)) return;
    enregistrer([...liste, etiquette]);
  }

  const autres = deConversations.filter((e) => !liste.includes(e));

  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-1.5">
        {liste.length === 0 && <li className="text-sm text-texte-secondaire">Aucune étiquette.</li>}
        {liste.map((e) => (
          <li key={e} className="inline-flex items-center gap-1 rounded-full border border-bordure bg-brume py-0.5 pl-2.5 pr-1 text-xs text-encre">
            {e}
            <button type="button" onClick={() => enregistrer(liste.filter((x) => x !== e))} className="rounded-full p-0.5 text-texte-secondaire hover:bg-bordure hover:text-encre" aria-label={`Retirer l'étiquette ${e}`}>
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {liste.length < MAX_ETIQUETTES_CONTACT && (
        <form onSubmit={ajouter} className="flex gap-2">
          <label htmlFor="nouvelle-etiquette" className="sr-only">
            Nouvelle étiquette
          </label>
          <input id="nouvelle-etiquette" list="etiquettes-fiche" value={saisie} maxLength={30} onChange={(e) => setSaisie(e.target.value)} placeholder="Ajouter une étiquette" className={`${CLASSES_CHAMP} h-9`} />
          <datalist id="etiquettes-fiche">
            {connues.filter((c) => !liste.includes(c)).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <button type="submit" className="shrink-0 rounded-lg border border-bordure-forte px-3 text-sm font-medium text-encre hover:bg-brume">
            Ajouter
          </button>
        </form>
      )}
      {autres.length > 0 && (
        <p className="text-xs text-texte-secondaire">
          Sur ses conversations : {autres.join(", ")}
        </p>
      )}
      {erreur && <p className="text-sm text-erreur">{erreur}</p>}
    </div>
  );
}
