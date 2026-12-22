"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { Bouton, Champ } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";

// Coordonnées modifiables. Le numéro d'un contact WhatsApp est son
// identifiant sur le canal (historique et accord y sont attachés) : il
// reste en lecture seule.
export function CoordonneesForm({
  contactId,
  nom,
  telephone,
  email,
  identifiant,
  telephoneModifiable,
}: {
  contactId: string;
  nom: string | null;
  telephone: string | null;
  email: string | null;
  identifiant: string | null;
  telephoneModifiable: boolean;
}) {
  const router = useRouter();
  const [edition, setEdition] = useState(false);
  const [valeurs, setValeurs] = useState({ nom: nom ?? "", telephone: telephone ?? "", email: email ?? "" });
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function enregistrer(e: React.FormEvent) {
    e.preventDefault();
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard("contact.modifier", {
      id: contactId,
      nom: valeurs.nom,
      email: valeurs.email,
      ...(telephoneModifiable ? { telephone: valeurs.telephone } : {}),
    });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    setEdition(false);
    router.refresh();
  }

  if (!edition) {
    return (
      <div>
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="text-texte-secondaire">Nom</dt>
            <dd className="text-encre">{nom || "—"}</dd>
          </div>
          <div>
            <dt className="text-texte-secondaire">Téléphone</dt>
            <dd className="tabular-nums text-encre">{telephone || "—"}</dd>
          </div>
          {identifiant && (
            <div>
              <dt className="text-texte-secondaire">Identifiant</dt>
              <dd className="break-all text-encre">{identifiant}</dd>
            </div>
          )}
          <div>
            <dt className="text-texte-secondaire">E-mail</dt>
            <dd className="break-all text-encre">{email || "—"}</dd>
          </div>
        </dl>
        <Bouton variante="secondaire" taille="petit" className="mt-4" icone={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdition(true)}>
          Modifier
        </Bouton>
      </div>
    );
  }

  return (
    <form onSubmit={enregistrer} className="space-y-3">
      <Champ label="Nom" value={valeurs.nom} maxLength={120} onChange={(e) => setValeurs((v) => ({ ...v, nom: e.target.value }))} />
      <Champ
        label="Téléphone"
        value={valeurs.telephone}
        inputMode="tel"
        disabled={!telephoneModifiable}
        aide={telephoneModifiable ? "Format international, par exemple +221 77 123 45 67." : "Le numéro WhatsApp identifie le contact : il ne peut pas être modifié."}
        onChange={(e) => setValeurs((v) => ({ ...v, telephone: e.target.value }))}
      />
      <Champ label="E-mail" type="email" value={valeurs.email} maxLength={200} onChange={(e) => setValeurs((v) => ({ ...v, email: e.target.value }))} />
      {erreur && <p className="text-sm text-erreur">{erreur}</p>}
      <div className="flex gap-2">
        <Bouton type="submit" taille="petit" disabled={envoi}>
          {envoi ? "Enregistrement…" : "Enregistrer"}
        </Bouton>
        <Bouton
          variante="secondaire"
          taille="petit"
          onClick={() => {
            setEdition(false);
            setValeurs({ nom: nom ?? "", telephone: telephone ?? "", email: email ?? "" });
            setErreur(null);
          }}
        >
          Annuler
        </Bouton>
      </div>
    </form>
  );
}
