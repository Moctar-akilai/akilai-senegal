"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { afficherErreur, Bouton, Champ, Modale, useEtatAction } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";

// Ajout d'un contact à la main (accord marketing « inconnu » : il se règle
// ensuite sur la fiche, avec sa source).
export function NouveauContactModal() {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [nom, setNom] = useState("");
  const [telephone, setTelephone] = useState("");
  const [email, setEmail] = useState("");
  const setErreur = afficherErreur;
  const [chargement, setChargement] = useState(false);
  const etatChargement = useEtatAction(chargement);

  function fermer() {
    setOuvert(false);
    setNom("");
    setTelephone("");
    setEmail("");
    setErreur(null);
  }

  async function enregistrer(e?: React.FormEvent) {
    e?.preventDefault();
    setChargement(true);
    setErreur(null);
    const resultat = await ecrireDashboard<{ id: string }>("contact.create", {
      nom: nom.trim() || null,
      telephone: telephone.trim(),
      email: email.trim() || null,
      statut: "prospect",
    });
    setChargement(false);
    if (!resultat.ok) return setErreur(resultat.error);
    fermer();
    if (resultat.data?.id) router.push(`/dashboard/crm/${resultat.data.id}`);
    else router.refresh();
  }

  return (
    <>
      <Bouton icone={<Plus className="h-4 w-4" />} onClick={() => setOuvert(true)}>
        Nouveau contact
      </Bouton>
      <Modale
        ouvert={ouvert}
        onFermer={fermer}
        titre="Nouveau contact"
        largeur="sm"
        actions={
          <>
            <Bouton variante="secondaire" onClick={fermer}>
              Annuler
            </Bouton>
            <Bouton onClick={() => enregistrer()} disabled={!telephone.trim()} etat={etatChargement} libelleSucces="Ajouté">
              Ajouter
            </Bouton>
          </>
        }
      >
        <form onSubmit={enregistrer} className="space-y-4">
          <Champ label="Nom" value={nom} onChange={(e) => setNom(e.target.value)} maxLength={120} autoComplete="off" />
          <Champ
            label="Téléphone"
            aide="Format international, par exemple +221 77 123 45 67."
            value={telephone}
            onChange={(e) => setTelephone(e.target.value)}
            inputMode="tel"
            required
          />
          <Champ label="E-mail (facultatif)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
        </form>
      </Modale>
    </>
  );
}
