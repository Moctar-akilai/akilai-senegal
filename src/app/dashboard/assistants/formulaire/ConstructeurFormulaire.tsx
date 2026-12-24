"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { afficherMessage, Bouton, Carte, Champ, CLASSES_CHAMP, EnTeteCarte, ListeDeroulante, Modale, useEtatAction, useModificationsNonEnregistrees } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { libelleCredits } from "@/lib/credits/credits-commun";
import { SECTEURS } from "@/lib/entreprise/profil-commun";
import {
  formulaireDepuisMetier,
  MAX_CHAMPS,
  MESSAGE_CONFIRMATION_DEFAUT,
  TYPES_CHAMP,
  type ChampFormulaire,
  type Formulaire,
  type TypeChamp,
} from "@/lib/demandes/demandes-commun";

type ChampEdition = ChampFormulaire & { choixTexte: string; uid: number };

let compteur = 0;
const versEdition = (c: ChampFormulaire): ChampEdition => ({ ...c, choixTexte: c.choix.join(", "), uid: ++compteur });

export function ConstructeurFormulaire({
  initial,
  existe,
  metier,
  assistantsActifs,
  tarifPhoto,
}: {
  initial: Formulaire;
  existe: boolean;
  metier: string | null;
  assistantsActifs: string[];
  tarifPhoto: number;
}) {
  const [nom, setNom] = useState(initial.nom);
  const [champs, setChamps] = useState<ChampEdition[]>(() => initial.champs.map(versEdition));
  const [confirmation, setConfirmation] = useState(initial.message_confirmation ?? "");
  const [decrire, setDecrire] = useState(initial.decrire_photos);
  const [envoi, setEnvoi] = useState(false);
  const etatEnvoi = useEtatAction(envoi);
  const setMessage = afficherMessage;
  // Formulaire proposé d'après le métier : bandeau d'information jusqu'au
  // premier enregistrement.
  const [propose, setPropose] = useState(!existe);
  const { marquerEnregistre } = useModificationsNonEnregistrees({ nom, champs, confirmation, decrire });
  const [modeleOuvert, setModeleOuvert] = useState(false);
  const [metierChoisi, setMetierChoisi] = useState(metier ?? "autre");

  const maj = (uid: number, v: Partial<ChampEdition>) => setChamps((cs) => cs.map((c) => (c.uid === uid ? { ...c, ...v } : c)));
  const deplacer = (i: number, sens: -1 | 1) =>
    setChamps((cs) => {
      const j = i + sens;
      if (j < 0 || j >= cs.length) return cs;
      const copie = [...cs];
      [copie[i], copie[j]] = [copie[j], copie[i]];
      return copie;
    });

  async function enregistrer() {
    setEnvoi(true);
    setMessage(null);
    const r = await ecrireDashboard("formulaire.enregistrer", {
      metier_code: metier,
      formulaire: {
        nom,
        message_confirmation: confirmation,
        decrire_photos: decrire,
        champs: champs.map((c) => ({ cle: c.cle, libelle: c.libelle, type: c.type, obligatoire: c.obligatoire, consigne: c.consigne, choix: c.choixTexte.split(",").map((x) => x.trim()).filter(Boolean) })),
      },
    });
    setEnvoi(false);
    setMessage(r.ok ? { type: "succes", texte: "Formulaire de demande enregistré" } : { type: "erreur", texte: r.error });
    if (r.ok) {
      setPropose(false);
      marquerEnregistre();
    }
  }

  function appliquerModele() {
    const f = formulaireDepuisMetier(metierChoisi);
    setNom(f.nom);
    setChamps(f.champs.map(versEdition));
    setModeleOuvert(false);
    setMessage({ type: "info", texte: "Modèle appliqué : relisez puis enregistrez." });
  }

  return (
    <div className="space-y-5">
      {propose && (
        <p role="status" className="rounded-lg bg-bleu-pale px-4 py-3 text-sm text-encre">
          Formulaire proposé d&apos;après votre métier : relisez-le puis enregistrez.
        </p>
      )}
      <div className="rounded-lg border border-bordure bg-carte px-4 py-3 text-sm text-texte-secondaire">
        {assistantsActifs.length > 0 ? (
          <>
            Utilisé par : <span className="font-medium text-encre">{assistantsActifs.join(", ")}</span>.{" "}
          </>
        ) : (
          <>Aucun assistant n&apos;enregistre encore de demandes : activez « Demandes qualifiées » dans la configuration de l&apos;assistant. </>
        )}
        <Link href="/dashboard/demandes" className="font-medium text-bleu-texte underline">
          Voir les demandes reçues
        </Link>
      </div>

      <Carte>
        <EnTeteCarte
          titre="Champs du formulaire"
          description="Pour chaque champ, la consigne aide l'assistant à poser la question au bon moment."
          action={
            <Bouton variante="discret" taille="petit" onClick={() => setModeleOuvert(true)}>
              Partir d&apos;un modèle
            </Bouton>
          }
        />
        <Champ label="Nom du formulaire" maxLength={80} value={nom} onChange={(e) => setNom(e.target.value)} aide="Ex. Demande de devis, Réservation. Visible dans l'écran Demandes." />
        <ol className="mt-4 space-y-3">
          {champs.map((c, i) => (
            <li key={c.uid} className="rounded-lg border border-bordure p-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
                <Champ label={`Champ ${i + 1}`} maxLength={80} value={c.libelle} onChange={(e) => maj(c.uid, { libelle: e.target.value })} />
                <ListeDeroulante label="Type" value={c.type} onChange={(e) => maj(c.uid, { type: e.target.value as TypeChamp })}>
                  {TYPES_CHAMP.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.libelle}
                    </option>
                  ))}
                </ListeDeroulante>
              </div>
              {c.type === "choix" && (
                <div className="mt-3">
                  <Champ label="Choix possibles (séparés par des virgules)" value={c.choixTexte} onChange={(e) => maj(c.uid, { choixTexte: e.target.value })} />
                </div>
              )}
              <div className="mt-3">
                <Champ
                  label="Consigne pour l'assistant (facultatif)"
                  maxLength={300}
                  value={c.consigne}
                  onChange={(e) => maj(c.uid, { consigne: e.target.value })}
                  placeholder={c.type === "photo" ? "Ex. Demandez une photo de la pièce concernée." : "Ex. Demandez une estimation si le contact ne connaît pas la valeur exacte."}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-encre">
                  <input type="checkbox" checked={c.obligatoire} onChange={(e) => maj(c.uid, { obligatoire: e.target.checked })} className="h-4 w-4 accent-encre" />
                  Obligatoire
                </label>
                <div className="flex gap-1">
                  <Bouton variante="discret" taille="petit" aria-label="Monter" disabled={i === 0} onClick={() => deplacer(i, -1)}>
                    <ArrowUp className="h-4 w-4" />
                  </Bouton>
                  <Bouton variante="discret" taille="petit" aria-label="Descendre" disabled={i === champs.length - 1} onClick={() => deplacer(i, 1)}>
                    <ArrowDown className="h-4 w-4" />
                  </Bouton>
                  <Bouton variante="discret" taille="petit" aria-label="Supprimer ce champ" onClick={() => setChamps((cs) => cs.filter((x) => x.uid !== c.uid))}>
                    <Trash2 className="h-4 w-4" />
                  </Bouton>
                </div>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-3">
          <Bouton
            variante="secondaire"
            taille="petit"
            icone={<Plus className="h-3.5 w-3.5" />}
            disabled={champs.length >= MAX_CHAMPS}
            onClick={() => setChamps((cs) => [...cs, versEdition({ cle: "", libelle: "", type: "texte", obligatoire: false, consigne: "", choix: [] })])}
          >
            Ajouter un champ
          </Bouton>
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Après la demande" />
        <div className="space-y-4">
          <div>
            <label htmlFor="message-confirmation" className="mb-1.5 block text-sm font-medium text-encre">
              Message de confirmation envoyé au contact
            </label>
            <textarea
              id="message-confirmation"
              rows={3}
              maxLength={600}
              value={confirmation}
              placeholder={MESSAGE_CONFIRMATION_DEFAUT}
              onChange={(e) => setConfirmation(e.target.value)}
              className={`${CLASSES_CHAMP} py-2`}
            />
            <p className="mt-1 text-xs text-texte-secondaire">Écrivez {"{reference}"} pour insérer la référence de la demande. Vide : message par défaut.</p>
          </div>
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" checked={decrire} onChange={(e) => setDecrire(e.target.checked)} className="mt-1 h-4 w-4 accent-encre" />
            <span>
              <span className="block text-sm font-medium text-encre">Décrire les photos pour l&apos;équipe</span>
              <span className="block text-xs text-texte-secondaire">
                L&apos;IA ajoute une courte description de chaque photo jointe à la demande. {libelleCredits(tarifPhoto)} par photo.
              </span>
            </span>
          </label>
          <p className="text-xs text-texte-secondaire">Chaque nouvelle demande crée une notification pour votre équipe (cloche du tableau de bord).</p>
        </div>
      </Carte>

      <div className="flex items-center gap-3">
        <Bouton onClick={enregistrer} etat={etatEnvoi}>
          Enregistrer le formulaire
        </Bouton>
      </div>

      <Modale
        ouvert={modeleOuvert}
        onFermer={() => setModeleOuvert(false)}
        titre="Partir d'un modèle"
        description="Les champs actuels seront remplacés (rien n'est enregistré avant votre clic sur « Enregistrer le formulaire »)."
        largeur="sm"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setModeleOuvert(false)}>
              Annuler
            </Bouton>
            <Bouton onClick={appliquerModele}>Appliquer</Bouton>
          </>
        }
      >
        <ListeDeroulante label="Métier" value={metierChoisi} onChange={(e) => setMetierChoisi(e.target.value)}>
          {SECTEURS.map((s) => (
            <option key={s.code} value={s.code}>
              {s.libelle}
            </option>
          ))}
        </ListeDeroulante>
      </Modale>
    </div>
  );
}
