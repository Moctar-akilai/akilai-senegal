"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import Link from "next/link";
import { Search, Zap } from "lucide-react";
import { commandeEnCours, filtrerReponses, insererReponse, type ReponseRapide } from "@/lib/boite/reponses-rapides-commun";
import { useReponsesRapides } from "./contexte";

// Réponses rapides dans une zone de saisie : menu ouvert en tapant « / »
// (début du champ ou après un espace) ou par le bouton éclair. Le texte
// choisi est inséré dans le champ, jamais envoyé directement.
export function useReponsesRapidesSaisie(
  texte: string,
  setTexte: (t: string) => void,
  champ: RefObject<HTMLTextAreaElement | null>
) {
  const reponses = useReponsesRapides();
  const [curseur, setCurseur] = useState(0);
  const [index, setIndex] = useState(0);
  // Échap ferme le menu jusqu'à la prochaine frappe.
  const [ferme, setFerme] = useState<string | null>(null);
  const commande = commandeEnCours(texte, curseur);
  const ouvert = reponses.length > 0 && commande !== null && ferme !== texte;
  const liste = ouvert ? filtrerReponses(reponses, commande.terme).slice(0, 8) : [];
  const indexValide = Math.min(index, Math.max(0, liste.length - 1));

  function lireCurseur() {
    const c = champ.current;
    if (c) setCurseur(c.selectionStart ?? c.value.length);
  }

  function inserer(r: ReponseRapide, depuisCommande: boolean) {
    const c = champ.current;
    const pos = c?.selectionStart ?? texte.length;
    const resultat = insererReponse(texte, depuisCommande ? commandeEnCours(texte, pos) : null, pos, r.contenu);
    setTexte(resultat.texte);
    setIndex(0);
    requestAnimationFrame(() => {
      const champActuel = champ.current;
      if (!champActuel) return;
      champActuel.focus();
      champActuel.setSelectionRange(resultat.curseur, resultat.curseur);
      setCurseur(resultat.curseur);
    });
  }

  // À appeler en premier dans le onKeyDown du champ : renvoie true si la
  // touche a été prise par le menu.
  function gererTouche(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!ouvert || liste.length === 0) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const pas = e.key === "ArrowDown" ? 1 : -1;
      setIndex((indexValide + pas + liste.length) % liste.length);
      return true;
    }
    if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      inserer(liste[indexValide], true);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setFerme(texte);
      return true;
    }
    return false;
  }

  const proprietesChamp = {
    onSelect: lireCurseur,
    onKeyUp: lireCurseur,
    onClick: lireCurseur,
    "aria-autocomplete": "list" as const,
  };

  const menu = ouvert ? (
    <MenuCommande liste={liste} index={indexValide} terme={commande.terme} onChoisir={(r) => inserer(r, true)} onSurvol={setIndex} />
  ) : null;

  return { menu, gererTouche, proprietesChamp, inserer, reponses, lireCurseur };
}

function MenuCommande({
  liste,
  index,
  terme,
  onChoisir,
  onSurvol,
}: {
  liste: ReponseRapide[];
  index: number;
  terme: string;
  onChoisir: (r: ReponseRapide) => void;
  onSurvol: (i: number) => void;
}) {
  return (
    <div
      className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-64 overflow-y-auto rounded-lg border border-bordure bg-carte p-1 shadow-[var(--shadow-flottant)]"
      role="listbox"
      aria-label="Réponses rapides"
    >
      {liste.length === 0 ? (
        <p className="px-3 py-2 text-xs text-texte-secondaire">Aucune réponse rapide pour « /{terme} ».</p>
      ) : (
        liste.map((r, i) => (
          <button
            key={r.id}
            type="button"
            role="option"
            aria-selected={i === index}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onSurvol(i)}
            onClick={() => onChoisir(r)}
            className={`block w-full rounded-md px-3 py-2 text-left ${i === index ? "bg-brume" : ""}`}
          >
            <span className="block text-xs font-semibold text-encre">/{r.raccourci}</span>
            <span className="line-clamp-2 text-xs text-texte-secondaire">{r.contenu}</span>
          </button>
        ))
      )}
      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-bordure px-3 pb-1 pt-2 text-[11px] text-texte-secondaire">
        <span>↑ ↓ pour choisir · Entrée pour insérer · Échap pour fermer</span>
        <Link href="/dashboard/messages/reponses-rapides" onMouseDown={(e) => e.preventDefault()} className="font-medium text-bleu-texte hover:underline">
          Gérer les réponses rapides
        </Link>
      </p>
    </div>
  );
}

// Bouton éclair : liste complète des réponses avec recherche.
export function BoutonReponsesRapides({ onChoisir, desactive }: { onChoisir: (r: ReponseRapide) => void; desactive?: boolean }) {
  const reponses = useReponsesRapides();
  const [ouvert, setOuvert] = useState(false);
  const [recherche, setRecherche] = useState("");
  const zone = useRef<HTMLDivElement>(null);
  const idListe = useId();

  useEffect(() => {
    if (!ouvert) return;
    function dehors(e: MouseEvent) {
      if (zone.current && !zone.current.contains(e.target as Node)) setOuvert(false);
    }
    document.addEventListener("mousedown", dehors);
    return () => document.removeEventListener("mousedown", dehors);
  }, [ouvert]);

  const liste = filtrerReponses(reponses, recherche);

  return (
    <div ref={zone} className="static">
      <button
        type="button"
        onClick={() => setOuvert((o) => !o)}
        disabled={desactive}
        aria-expanded={ouvert}
        aria-controls={idListe}
        className="mb-0.5 rounded-lg p-2 text-texte-secondaire transition-colors hover:bg-bordure/60 hover:text-encre disabled:opacity-50"
        aria-label="Réponses rapides"
        title="Réponses rapides (ou tapez « / »)"
      >
        <Zap className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
      </button>
      {ouvert && (
        <div
          id={idListe}
          className="absolute inset-x-0 bottom-full z-20 mb-2 rounded-lg border border-bordure bg-carte shadow-[var(--shadow-flottant)]"
        >
          <div className="flex items-center justify-between border-b border-bordure px-3 py-2">
            <p className="text-xs font-semibold text-encre">Réponses rapides</p>
            <Link href="/dashboard/messages/reponses-rapides" className="text-xs font-medium text-bleu-texte hover:underline">
              Gérer les réponses rapides
            </Link>
          </div>
          {reponses.length === 0 ? (
            <p className="px-3 py-3 text-xs text-texte-secondaire">
              Aucune réponse rapide. Enregistrez vos textes fréquents avec « Gérer les réponses rapides », puis tapez « / » pour les insérer.
            </p>
          ) : (
            <>
              <div className="relative border-b border-bordure px-2 py-2">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gris" aria-hidden="true" />
                <input
                  autoFocus
                  value={recherche}
                  onChange={(e) => setRecherche(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setOuvert(false);
                    if (e.key === "Enter" && liste[0]) {
                      e.preventDefault();
                      onChoisir(liste[0]);
                      setOuvert(false);
                    }
                  }}
                  placeholder="Rechercher…"
                  aria-label="Rechercher une réponse rapide"
                  className="w-full rounded-md border border-bordure bg-brume py-1.5 pl-7 pr-2 text-base outline-none focus:border-bleu sm:text-sm"
                />
              </div>
              <ul className="max-h-60 overflow-y-auto p-1">
                {liste.length === 0 && <li className="px-3 py-2 text-xs text-texte-secondaire">Aucun résultat.</li>}
                {liste.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onChoisir(r);
                        setOuvert(false);
                        setRecherche("");
                      }}
                      className="block w-full rounded-md px-3 py-2 text-left hover:bg-brume"
                    >
                      <span className="block text-xs font-semibold text-encre">/{r.raccourci}</span>
                      <span className="line-clamp-2 text-xs text-texte-secondaire">{r.contenu}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
