"use client";

import { useState, type DragEvent, type ReactNode } from "react";
import { ChevronRight, Folder, FolderOpen, MoreVertical, Pencil, Trash2 } from "lucide-react";
import { arbreAplati, cheminDossier, type DossierMedia } from "@/lib/publication/dossiers-commun";
import { Bouton, Champ, Modale } from "@/components/ui";

// ============================================================================
// Dossiers de la médiathèque (migration 070) : fil d'Ariane, tuiles de
// dossier (cibles du glisser-déposer), fenêtres de nom et de déplacement.
// Utilisé par la médiathèque et par le sélecteur de médias de l'éditeur.
// ============================================================================

export const TYPE_GLISSER = "application/x-akilai-medias";

// Cible de dépôt : reçoit les identifiants des médias glissés.
export function cibleDepot(onDeposer: ((ids: string[]) => void) | undefined, setSurvol?: (v: boolean) => void) {
  if (!onDeposer) return {};
  return {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(TYPE_GLISSER)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setSurvol?.(true);
    },
    onDragLeave: () => setSurvol?.(false),
    onDrop: (e: DragEvent) => {
      setSurvol?.(false);
      const brut = e.dataTransfer.getData(TYPE_GLISSER);
      if (!brut) return;
      e.preventDefault();
      try {
        const ids = JSON.parse(brut);
        if (Array.isArray(ids) && ids.length) onDeposer(ids.filter((x) => typeof x === "string"));
      } catch {
        // Glissé d'ailleurs : ignoré.
      }
    },
  };
}

function ElementAriane({ libelle, actif, onClick, onDeposer }: { libelle: string; actif: boolean; onClick: () => void; onDeposer?: (ids: string[]) => void }) {
  const [survol, setSurvol] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={actif ? "location" : undefined}
      {...cibleDepot(onDeposer, setSurvol)}
      className={`max-w-[12rem] truncate rounded-md px-1.5 py-1 text-sm transition-colors ${actif ? "font-semibold text-encre" : "text-bleu-texte hover:underline"} ${survol ? "bg-bleu-pale ring-2 ring-bleu" : ""}`}
    >
      {libelle}
    </button>
  );
}

export function FilAriane({ dossiers, courant, onAller, onDeposer }: { dossiers: DossierMedia[]; courant: string | null; onAller: (id: string | null) => void; onDeposer?: (ids: string[], dossierId: string | null) => void }) {
  const chemin = cheminDossier(dossiers, courant);
  return (
    <nav aria-label="Dossiers" className="flex min-w-0 flex-wrap items-center gap-0.5">
      <ElementAriane libelle="Médiathèque" actif={courant === null} onClick={() => onAller(null)} onDeposer={onDeposer ? (ids) => onDeposer(ids, null) : undefined} />
      {chemin.map((d, i) => (
        <span key={d.id} className="flex min-w-0 items-center gap-0.5">
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gris" aria-hidden="true" />
          <ElementAriane libelle={d.nom} actif={i === chemin.length - 1} onClick={() => onAller(d.id)} onDeposer={onDeposer ? (ids) => onDeposer(ids, d.id) : undefined} />
        </span>
      ))}
    </nav>
  );
}

export function TuileDossier({
  dossier,
  nombre,
  onOuvrir,
  onRenommer,
  onSupprimer,
  onDeposer,
}: {
  dossier: DossierMedia;
  nombre: number;
  onOuvrir: () => void;
  onRenommer?: () => void;
  onSupprimer?: () => void;
  onDeposer?: (ids: string[]) => void;
}) {
  const [survol, setSurvol] = useState(false);
  const [menu, setMenu] = useState(false);
  return (
    <div
      {...cibleDepot(onDeposer, setSurvol)}
      className={`group relative flex items-center gap-3 rounded-lg border bg-carte px-3 py-3 transition-colors ${survol ? "border-bleu bg-bleu-pale ring-2 ring-bleu" : "border-bordure hover:border-bordure-forte"}`}
    >
      <button type="button" onClick={onOuvrir} className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-bleu">
        {survol ? <FolderOpen className="h-6 w-6 shrink-0 text-bleu-texte" aria-hidden="true" /> : <Folder className="h-6 w-6 shrink-0 text-bleu-texte" aria-hidden="true" />}
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-encre">{dossier.nom}</span>
          <span className="block text-xs text-texte-secondaire">{nombre === 0 ? "Vide" : `${nombre} élément${nombre > 1 ? "s" : ""}`}</span>
        </span>
      </button>
      {(onRenommer || onSupprimer) && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-expanded={menu}
            aria-label={`Actions du dossier ${dossier.nom}`}
            className="rounded-md p-1.5 text-texte-secondaire hover:bg-brume hover:text-encre"
          >
            <MoreVertical className="h-4 w-4" aria-hidden="true" />
          </button>
          {menu && (
            <div className="absolute right-0 top-full z-20 mt-1 w-44 rounded-lg border border-bordure bg-carte p-1 shadow-[var(--shadow-flottant)]" onMouseLeave={() => setMenu(false)}>
              {onRenommer && (
                <button type="button" onClick={() => (setMenu(false), onRenommer())} className="flex h-10 w-full items-center gap-2 rounded-md px-3 text-sm text-encre hover:bg-brume">
                  <Pencil className="h-4 w-4" aria-hidden="true" /> Renommer
                </button>
              )}
              {onSupprimer && (
                <button
                  type="button"
                  onClick={() => (setMenu(false), onSupprimer())}
                  disabled={nombre > 0}
                  title={nombre > 0 ? "Seul un dossier vide peut être supprimé." : undefined}
                  className="flex h-10 w-full items-center gap-2 rounded-md px-3 text-sm text-erreur hover:bg-erreur-pastel disabled:cursor-not-allowed disabled:text-texte-secondaire disabled:hover:bg-transparent"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Supprimer
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Nom d'un nouveau dossier ou renommage.
export function ModaleNomDossier({ titre, initial, enCours, onValider, onFermer }: { titre: string; initial: string; enCours: boolean; onValider: (nom: string) => void; onFermer: () => void }) {
  const [nom, setNom] = useState(initial);
  return (
    <Modale
      ouvert
      titre={titre}
      onFermer={onFermer}
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer} disabled={enCours}>
            Annuler
          </Bouton>
          <Bouton onClick={() => onValider(nom)} etat={enCours ? "encours" : "repos"} libelleEncours="Enregistrement…" disabled={!nom.trim()}>
            Enregistrer
          </Bouton>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (nom.trim()) onValider(nom);
        }}
      >
        <Champ label="Nom du dossier" value={nom} autoFocus maxLength={80} onChange={(e) => setNom(e.target.value)} />
      </form>
    </Modale>
  );
}

// Choix d'un dossier (déplacement ou import).
export function ListeDossiers({ dossiers, choisi, onChoisir, exclure }: { dossiers: DossierMedia[]; choisi: string | null | undefined; onChoisir: (id: string | null) => void; exclure?: string | null }): ReactNode {
  const lignes = [{ dossier: null as DossierMedia | null, profondeur: -1 }, ...arbreAplati(dossiers)];
  return (
    <ul role="listbox" aria-label="Dossiers" className="max-h-72 space-y-0.5 overflow-y-auto rounded-lg border border-bordure p-1">
      {lignes.map(({ dossier, profondeur }) => {
        const id = dossier?.id ?? null;
        const actif = choisi !== undefined && choisi === id;
        const desactive = exclure !== undefined && exclure === id;
        return (
          <li key={id ?? "racine"}>
            <button
              type="button"
              role="option"
              aria-selected={actif}
              disabled={desactive}
              onClick={() => onChoisir(id)}
              style={{ paddingLeft: 12 + Math.max(0, profondeur + 1) * 16 }}
              className={`flex h-10 w-full items-center gap-2 rounded-md pr-3 text-left text-sm ${actif ? "bg-bleu-pale font-medium text-encre" : "text-encre hover:bg-brume"} disabled:cursor-not-allowed disabled:text-texte-secondaire`}
            >
              <Folder className="h-4 w-4 shrink-0 text-bleu-texte" aria-hidden="true" />
              <span className="truncate">{dossier ? dossier.nom : "Médiathèque (racine)"}</span>
              {desactive && <span className="ml-auto shrink-0 text-xs text-texte-secondaire">Dossier actuel</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function ModaleDeplacer({ dossiers, nombre, courant, enCours, onValider, onFermer }: { dossiers: DossierMedia[]; nombre: number; courant?: string | null; enCours: boolean; onValider: (id: string | null) => void; onFermer: () => void }) {
  const [choisi, setChoisi] = useState<string | null | undefined>(undefined);
  return (
    <Modale
      ouvert
      titre={`Déplacer ${nombre} fichier${nombre > 1 ? "s" : ""}`}
      description="Choisissez le dossier de destination."
      onFermer={onFermer}
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer} disabled={enCours}>
            Annuler
          </Bouton>
          <Bouton onClick={() => choisi !== undefined && onValider(choisi)} disabled={choisi === undefined} etat={enCours ? "encours" : "repos"} libelleEncours="Déplacement…">
            Déplacer ici
          </Bouton>
        </>
      }
    >
      <ListeDossiers dossiers={dossiers} choisi={choisi} onChoisir={setChoisi} exclure={courant} />
    </Modale>
  );
}
