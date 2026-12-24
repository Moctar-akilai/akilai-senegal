"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { lireCompteurSucces, messageErreur, notifier } from "@/lib/interface/notifications";
import type { EtatBouton } from "./Bouton";

// ============================================================================
// Action d'un bouton : état « en cours » (bouton désactivé, pas de double
// clic), puis « Enregistré » pendant 2 s et notification de succès, ou
// notification d'erreur avec le message du serveur. Ne change rien à l'action
// elle-même : `executer(() => ecrireDashboard(...), { succes: "Horaires
// enregistrés" })` renvoie son résultat tel quel (null si un envoi est déjà
// en cours).
// ============================================================================

export const DUREE_ETAT_SUCCES = 2000;

type Resultat = { ok: boolean; error?: string };

export type OptionsAction<R> = {
  // Notification de succès (texte court et précis) ; absent = aucune.
  succes?: string | ((r: R) => string | null);
  // Remplace le message d'erreur du serveur.
  erreur?: string;
  // Erreur affichée par la page elle-même (champ en rouge…) : pas de notification.
  sansNotificationErreur?: boolean;
};

export function useAction() {
  const [etat, setEtat] = useState<EtatBouton>("repos");
  const enCours = useRef(false);
  const minuterie = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (minuterie.current) clearTimeout(minuterie.current);
  }, []);

  const executer = useCallback(async <R extends Resultat>(fn: () => Promise<R>, options: OptionsAction<R> = {}): Promise<R | null> => {
    if (enCours.current) return null;
    enCours.current = true;
    if (minuterie.current) clearTimeout(minuterie.current);
    setEtat("encours");
    let r: R;
    try {
      r = await fn();
    } catch {
      r = { ok: false, error: "Impossible de contacter le serveur. Vérifiez votre connexion puis réessayez." } as R;
    }
    enCours.current = false;
    if (r.ok) {
      setEtat("succes");
      minuterie.current = setTimeout(() => setEtat("repos"), DUREE_ETAT_SUCCES);
      const texte = typeof options.succes === "function" ? options.succes(r) : options.succes;
      if (texte) notifier.succes(texte);
    } else {
      setEtat("repos");
      if (!options.sansNotificationErreur) notifier.erreur(options.erreur ?? messageErreur(r.error));
    }
    return r;
  }, []);

  return { etat, executer, enCours: etat === "encours" };
}

// État d'un bouton dont l'action est déjà écrite avec un booléen « en cours »
// (`const [envoi, setEnvoi] = useState(false)`) : « encours » pendant
// l'action, puis « succes » pendant 2 s si un succès a été annoncé
// (`notifier.succes`) entre-temps, sinon retour à « repos ».
export function useEtatAction(enCours: boolean): EtatBouton {
  const [succes, setSucces] = useState(false);
  const [precedent, setPrecedent] = useState({ enCours, compteur: 0 });
  if (precedent.enCours !== enCours) {
    const compteur = lireCompteurSucces();
    if (!enCours && compteur > precedent.compteur) setSucces(true);
    if (enCours) setSucces(false);
    setPrecedent({ enCours, compteur });
  }
  useEffect(() => {
    if (!succes) return;
    const t = setTimeout(() => setSucces(false), DUREE_ETAT_SUCCES);
    return () => clearTimeout(t);
  }, [succes]);
  return enCours ? "encours" : succes ? "succes" : "repos";
}
