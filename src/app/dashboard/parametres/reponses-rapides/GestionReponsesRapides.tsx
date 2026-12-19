"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2, Zap } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  MAX_CONTENU_REPONSE,
  MAX_REPONSES_RAPIDES,
  normaliserRaccourci,
  validerReponseRapide,
  type ReponseRapide,
} from "@/lib/boite/reponses-rapides-commun";
import { Bouton, Carte, Champ, CLASSES_CHAMP, Modale, PageVide } from "@/components/ui";

type Edition = { id: string | null; raccourci: string; contenu: string };

export function GestionReponsesRapides({ reponses }: { reponses: ReponseRapide[] }) {
  const router = useRouter();
  const [edition, setEdition] = useState<Edition | null>(null);
  const [aSupprimer, setASupprimer] = useState<ReponseRapide | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  function ouvrir(e: Edition) {
    setErreur(null);
    setEdition(e);
  }

  async function enregistrer() {
    if (!edition || enCours) return;
    const v = validerReponseRapide(edition);
    if (!v.ok) {
      setErreur(v.erreur);
      return;
    }
    setEnCours(true);
    setErreur(null);
    const r = edition.id
      ? await ecrireDashboard("reponseRapide.modifier", { id: edition.id, raccourci: v.raccourci, contenu: v.contenu })
      : await ecrireDashboard("reponseRapide.creer", { raccourci: v.raccourci, contenu: v.contenu });
    setEnCours(false);
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    setEdition(null);
    router.refresh();
  }

  async function supprimer() {
    if (!aSupprimer || enCours) return;
    setEnCours(true);
    const r = await ecrireDashboard("reponseRapide.supprimer", { id: aSupprimer.id });
    setEnCours(false);
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    setASupprimer(null);
    router.refresh();
  }

  const limiteAtteinte = reponses.length >= MAX_REPONSES_RAPIDES;

  return (
    <>
      {erreur && !edition && (
        <p className="mb-4 rounded-lg bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte" role="alert">
          {erreur}
        </p>
      )}
      {reponses.length === 0 ? (
        <PageVide
          icone={<Zap className="h-5 w-5" aria-hidden="true" />}
          titre="Aucune réponse rapide"
          aide="Par exemple « /horaires » pour vos heures d'ouverture ou « /adresse » pour indiquer où vous trouver."
          action={
            <Bouton icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => ouvrir({ id: null, raccourci: "", contenu: "" })}>
              Ajouter une réponse rapide
            </Bouton>
          }
        />
      ) : (
        <Carte padding={false}>
          <div className="flex items-center justify-between gap-3 border-b border-bordure px-4 py-3 sm:px-5">
            <p className="text-sm text-texte-secondaire">
              {reponses.length} réponse{reponses.length > 1 ? "s" : ""} sur {MAX_REPONSES_RAPIDES} au plus
            </p>
            <Bouton
              taille="petit"
              icone={<Plus className="h-4 w-4" aria-hidden="true" />}
              disabled={limiteAtteinte}
              onClick={() => ouvrir({ id: null, raccourci: "", contenu: "" })}
            >
              Ajouter
            </Bouton>
          </div>
          <ul>
            {reponses.map((r) => (
              <li key={r.id} className="flex items-start gap-3 border-b border-bordure px-4 py-3 last:border-b-0 sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-encre">/{r.raccourci}</p>
                  <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-sm text-texte-secondaire">{r.contenu}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    onClick={() => ouvrir({ id: r.id, raccourci: r.raccourci, contenu: r.contenu })}
                    className="rounded-lg p-2 text-texte-secondaire hover:bg-brume hover:text-encre"
                    aria-label={`Modifier /${r.raccourci}`}
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setErreur(null);
                      setASupprimer(r);
                    }}
                    className="rounded-lg p-2 text-texte-secondaire hover:bg-erreur-pastel hover:text-erreur-pastel-texte"
                    aria-label={`Supprimer /${r.raccourci}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Carte>
      )}

      <Modale
        ouvert={edition !== null}
        titre={edition?.id ? "Modifier la réponse rapide" : "Nouvelle réponse rapide"}
        onFermer={() => setEdition(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setEdition(null)}>
              Annuler
            </Bouton>
            <Bouton onClick={enregistrer} disabled={enCours}>
              {enCours ? "Enregistrement…" : "Enregistrer"}
            </Bouton>
          </>
        }
      >
        {edition && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              enregistrer();
            }}
          >
            {erreur && (
              <p className="rounded-lg bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte" role="alert">
                {erreur}
              </p>
            )}
            <Champ
              label="Raccourci"
              aide={`À taper après « / » dans la boîte de réception : /${normaliserRaccourci(edition.raccourci) || "horaires"}`}
              value={edition.raccourci}
              onChange={(e) => setEdition({ ...edition, raccourci: e.target.value })}
              maxLength={31}
              placeholder="horaires"
              autoFocus
            />
            <div>
              <label htmlFor="contenu-reponse" className="mb-1.5 block text-sm font-medium text-encre">
                Texte
              </label>
              <textarea
                id="contenu-reponse"
                value={edition.contenu}
                onChange={(e) => setEdition({ ...edition, contenu: e.target.value })}
                rows={5}
                maxLength={MAX_CONTENU_REPONSE}
                placeholder="Nous sommes ouverts du lundi au samedi, de 9 h à 19 h."
                className={`${CLASSES_CHAMP} py-2`}
              />
              <p className="mt-1 text-xs text-texte-secondaire">
                {edition.contenu.length} / {MAX_CONTENU_REPONSE} caractères
              </p>
            </div>
          </form>
        )}
      </Modale>

      <Modale
        ouvert={aSupprimer !== null}
        titre="Supprimer cette réponse rapide ?"
        description={aSupprimer ? `« /${aSupprimer.raccourci} » ne sera plus proposée dans la boîte de réception.` : undefined}
        onFermer={() => setASupprimer(null)}
        largeur="sm"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setASupprimer(null)}>
              Annuler
            </Bouton>
            <Bouton variante="danger" onClick={supprimer} disabled={enCours}>
              {enCours ? "Suppression…" : "Supprimer"}
            </Bouton>
          </>
        }
      />
    </>
  );
}
