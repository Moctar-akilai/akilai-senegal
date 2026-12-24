"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bouton, Champ, ListeDeroulante, Modale } from "@/components/ui";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import { MAX_SECTEUR_AUTRE, SECTEURS } from "@/lib/entreprise/profil-commun";

// Changement du secteur d'un compte par un administrateur (migration 068) :
// fenêtre de confirmation (ce qui change / ce qui est conservé), option
// « Proposer le nouveau modèle aux assistants ». Rien d'autre n'est modifié
// automatiquement (assistants, modules, données).
export function ChangerSecteurAdmin({
  gestionnaireId,
  secteurActuel,
  libelleActuel,
  nbAssistants,
  modules,
}: {
  gestionnaireId: string;
  secteurActuel: string | null;
  libelleActuel: string;
  nbAssistants: number;
  modules: string[];
}) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [secteur, setSecteur] = useState("");
  const [autre, setAutre] = useState("");
  const [proposer, setProposer] = useState(true);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const nouveau = SECTEURS.find((s) => s.code === secteur);
  const libelleNouveau = secteur === "autre" ? autre.trim() || "Autre" : (nouveau?.libelle ?? "");
  const quitteRestauration = secteurActuel === "restauration" && secteur !== "" && secteur !== "restauration" && modules.includes("restaurant");

  async function confirmer() {
    setErreur(null);
    setEnvoi(true);
    const res = await ecrireAdmin("client.changerSecteur", { gestionnaireId, secteur_code: secteur, secteur_autre: autre, proposerModele: proposer });
    setEnvoi(false);
    if (!res.ok) {
      setErreur(res.error);
      return;
    }
    setOuvert(false);
    router.refresh();
  }

  return (
    <div id="secteur" className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-texte-secondaire">Secteur d&apos;activité :</span>
      <span className="text-sm font-medium text-encre">{libelleActuel}</span>
      <button
        type="button"
        onClick={() => {
          setSecteur("");
          setAutre("");
          setProposer(true);
          setErreur(null);
          setOuvert(true);
        }}
        className="rounded-lg border border-bordure px-3 py-1 text-xs font-medium text-encre hover:bg-brume"
      >
        Changer le secteur
      </button>
      <Modale
        ouvert={ouvert}
        onFermer={() => !envoi && setOuvert(false)}
        titre="Changer le secteur d'activité"
        description={`Secteur actuel : ${libelleActuel}. Le client ne peut pas le changer lui-même.`}
        largeur="lg"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setOuvert(false)} disabled={envoi}>
              Annuler
            </Bouton>
            <Bouton onClick={confirmer} disabled={envoi || !secteur || (secteur === "autre" && !autre.trim()) || (secteur === secteurActuel && secteur !== "autre")}>
              {envoi ? "Changement…" : "Confirmer le changement"}
            </Bouton>
          </>
        }
      >
        <div className="space-y-4">
          <ListeDeroulante label="Nouveau secteur" value={secteur} onChange={(e) => setSecteur(e.target.value)}>
            <option value="">Choisir un secteur</option>
            {SECTEURS.map((s) => (
              <option key={s.code} value={s.code} disabled={s.code === secteurActuel && s.code !== "autre"}>
                {s.libelle}
              </option>
            ))}
          </ListeDeroulante>
          {secteur === "autre" && <Champ label="Secteur précis" value={autre} maxLength={MAX_SECTEUR_AUTRE} onChange={(e) => setAutre(e.target.value)} />}

          {secteur && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-bordure p-3">
                <p className="text-sm font-medium text-encre">Ce qui change</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-texte-secondaire">
                  <li>Le métier affiché du compte et de ses {nbAssistants} assistant{nbAssistants > 1 ? "s" : ""} devient « {libelleNouveau} ».</li>
                  <li>Les modèles proposés (nouvel assistant, bibliothèque de modèles WhatsApp, formulaire de demande) suivent le nouveau métier.</li>
                  {proposer && <li>Un bandeau « Appliquer un modèle de métier » apparaît sur chaque assistant, avec une notification au client.</li>}
                </ul>
              </div>
              <div className="rounded-lg border border-bordure p-3">
                <p className="text-sm font-medium text-encre">Ce qui est conservé</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-texte-secondaire">
                  <li>Les consignes, questions, sujets et outils des assistants (rien n&apos;est appliqué sans le client).</li>
                  <li>Les modules actifs ({modules.length ? modules.join(", ") : "aucun"}) : jamais modifiés automatiquement.</li>
                  <li>Contacts, conversations, commandes, menu, modèles WhatsApp, campagnes.</li>
                </ul>
              </div>
            </div>
          )}
          {quitteRestauration && (
            <p className="rounded-lg bg-attention-pastel p-3 text-xs text-attention-pastel-texte">
              Le module Restaurant reste actif. Désactivez-le séparément dans Publication et modules si le client n&apos;en a plus besoin.
            </p>
          )}
          <label className="flex items-start gap-2 text-sm text-encre">
            <input type="checkbox" checked={proposer} onChange={(e) => setProposer(e.target.checked)} className="mt-0.5 h-4 w-4 accent-encre" />
            <span>
              Proposer le nouveau modèle aux assistants
              <span className="block text-xs text-texte-secondaire">Le client choisit ce qu&apos;il reprend ; rien n&apos;est retiré.</span>
            </span>
          </label>
          {erreur && (
            <p role="alert" className="text-sm text-erreur">
              {erreur}
            </p>
          )}
        </div>
      </Modale>
    </div>
  );
}
