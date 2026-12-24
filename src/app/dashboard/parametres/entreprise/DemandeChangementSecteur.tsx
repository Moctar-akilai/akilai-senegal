"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import { Bouton, Champ, ListeDeroulante, Modale } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { MAX_SECTEUR_AUTRE, SECTEURS } from "@/lib/entreprise/profil-commun";

// Fenêtre de demande à AkilAI : changement du secteur, ou ajout d'un métier
// (migration 069). Même notification aux administrateurs.
export function ModaleDemandeMetier({
  ouvert,
  onFermer,
  nature,
  exclus,
  onEnvoyee,
}: {
  ouvert: boolean;
  onFermer: () => void;
  nature: "changement" | "ajout";
  exclus: readonly string[];
  onEnvoyee: (message: string) => void;
}) {
  const [secteur, setSecteur] = useState("");
  const [autre, setAutre] = useState("");
  const [motif, setMotif] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function envoyer() {
    setErreur(null);
    setEnvoi(true);
    const res = await ecrireDashboard<{ dejaEnvoyee: boolean }>("entreprise.demanderChangementSecteur", { secteur_code: secteur, secteur_autre: autre, motif, nature });
    setEnvoi(false);
    if (!res.ok) {
      setErreur(res.error);
      return;
    }
    setSecteur("");
    setAutre("");
    setMotif("");
    onFermer();
    onEnvoyee(res.data.dejaEnvoyee ? "Une demande a déjà été envoyée aujourd'hui : l'équipe AkilAI revient vers vous." : "Demande envoyée : l'équipe AkilAI revient vers vous.");
  }

  return (
    <Modale
      ouvert={ouvert}
      onFermer={() => !envoi && onFermer()}
      titre={nature === "ajout" ? "Ajouter un métier" : "Demander un changement de métier"}
      description={
        nature === "ajout"
          ? "Votre demande est transmise à l'équipe AkilAI. Une fois le métier ouvert, vous pourrez créer un assistant pour ce métier."
          : "Votre demande est transmise à l'équipe AkilAI. Rien ne change avant son accord : vos assistants, vos consignes et vos données sont conservés."
      }
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer} disabled={envoi}>
            Annuler
          </Bouton>
          <Bouton onClick={envoyer} disabled={envoi || !secteur || (secteur === "autre" && !autre.trim())}>
            {envoi ? "Envoi…" : "Envoyer la demande"}
          </Bouton>
        </>
      }
    >
      <div className="space-y-4">
        <ListeDeroulante label="Métier souhaité" value={secteur} onChange={(e) => setSecteur(e.target.value)}>
          <option value="">Choisir un métier</option>
          {SECTEURS.filter((s) => !exclus.includes(s.code) || s.code === "autre").map((s) => (
            <option key={s.code} value={s.code}>
              {s.libelle}
            </option>
          ))}
        </ListeDeroulante>
        {secteur === "autre" && <Champ label="Votre métier" value={autre} maxLength={MAX_SECTEUR_AUTRE} onChange={(e) => setAutre(e.target.value)} placeholder="Exemple : librairie, agriculture…" />}
        <Champ label="Précision (facultatif)" value={motif} maxLength={300} onChange={(e) => setMotif(e.target.value)} placeholder="Exemple : nous avons ouvert un restaurant" />
        {erreur && (
          <p role="alert" className="text-sm text-erreur">
            {erreur}
          </p>
        )}
      </div>
    </Modale>
  );
}

// Bouton « Ajouter un métier » (création d'assistant) : demande à AkilAI.
export function BoutonAjouterMetier({ ouverts }: { ouverts: readonly string[] }) {
  const [ouvert, setOuvert] = useState(false);
  const [envoyee, setEnvoyee] = useState<string | null>(null);
  return (
    <div>
      <Bouton taille="petit" variante="secondaire" onClick={() => setOuvert(true)}>
        Ajouter un métier
      </Bouton>
      {envoyee && (
        <p role="status" className="mt-2 text-xs text-succes-pastel-texte">
          {envoyee}
        </p>
      )}
      <ModaleDemandeMetier ouvert={ouvert} onFermer={() => setOuvert(false)} nature="ajout" exclus={ouverts} onEnvoyee={setEnvoyee} />
    </div>
  );
}

// Secteur d'activité déjà choisi : affiché en lecture seule. Le client peut
// seulement demander un changement à AkilAI (notification aux admins).
export function SecteurVerrouille({ libelle, code }: { libelle: string; code: string }) {
  const [ouvert, setOuvert] = useState(false);
  const [envoyee, setEnvoyee] = useState<string | null>(null);

  return (
    <div>
      <p className="mb-1.5 block text-sm font-medium text-encre">Secteur d&apos;activité</p>
      <div className="flex flex-col gap-3 rounded-lg border border-bordure bg-brume p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-texte-secondaire" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-encre">{libelle}</p>
            <p className="text-xs text-texte-secondaire">Pour changer de métier, contactez AkilAI.</p>
          </div>
        </div>
        <Bouton
          taille="petit"
          variante="secondaire"
          onClick={() => setOuvert(true)}
        >
          Demander un changement
        </Bouton>
      </div>
      {envoyee && (
        <p role="status" className="mt-2 text-xs text-succes-pastel-texte">
          {envoyee}
        </p>
      )}
      <ModaleDemandeMetier ouvert={ouvert} onFermer={() => setOuvert(false)} nature="changement" exclus={[code]} onEnvoyee={setEnvoyee} />
    </div>
  );
}
