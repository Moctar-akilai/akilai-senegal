"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Modale } from "@/components/ui";

// Suppression définitive d'un contact depuis sa fiche. Ses conversations et
// messages partent avec lui ; ses fiches clients HubRise sont anonymisées.
export function SupprimerContact({ contactId, nom }: { contactId: string; nom: string }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function supprimer() {
    setOccupe(true);
    setErreur(null);
    const r = await ecrireDashboard("contact.supprimer", { id: contactId });
    setOccupe(false);
    if (!r.ok) return setErreur(r.error);
    router.push("/dashboard/crm");
    router.refresh();
  }

  return (
    <div className="border-t border-bordure pt-4">
      <Bouton variante="discret" taille="petit" icone={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => setOuvert(true)}>
        Supprimer le contact
      </Bouton>
      <Modale
        ouvert={ouvert}
        onFermer={() => !occupe && setOuvert(false)}
        titre="Supprimer ce contact ?"
        description={`« ${nom} » sera supprimé définitivement avec ses conversations et ses messages. Ses commandes et rendez-vous sont gardés sans son nom de contact. S'il est client chez HubRise, sa fiche y est anonymisée.`}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setOuvert(false)} disabled={occupe}>
              Annuler
            </Bouton>
            <Bouton variante="danger" onClick={supprimer} disabled={occupe}>
              {occupe ? "Suppression…" : "Supprimer"}
            </Bouton>
          </>
        }
      >
        {erreur && <p className="text-sm text-erreur-pastel-texte">{erreur}</p>}
      </Modale>
    </div>
  );
}
