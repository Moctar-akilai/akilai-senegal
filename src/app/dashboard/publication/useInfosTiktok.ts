"use client";

import { useEffect, useState } from "react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";

// Réglages du compte TikTok de destination (creator_info), relus à chaque
// ouverture de l'éditeur en publication directe : pseudo et avatar,
// visibilités proposées, interactions désactivées par le créateur, durée
// maximale des vidéos. L'avatar renvoyé par TikTok n'est valable que 2 h.
export type InfosCreateurTiktok = {
  username: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  confidentialites: string[];
  commentairesDesactives: boolean;
  duoDesactive: boolean;
  stitchDesactive: boolean;
  dureeMaxSecondes: number | null;
  audite: boolean;
};

export type EtatTiktok = { chargement: boolean; infos: InfosCreateurTiktok | null; erreur: string | null };

export function useInfosTiktok(compteId: string | null): EtatTiktok | null {
  const [lu, setLu] = useState<{ cle: string; infos: InfosCreateurTiktok | null; erreur: string | null } | null>(null);

  useEffect(() => {
    if (!compteId) return;
    let annule = false;
    ecrireDashboard<InfosCreateurTiktok>("comptePublication.infosTiktok", { id: compteId }).then((r) => {
      if (annule) return;
      setLu(r.ok ? { cle: compteId, infos: r.data, erreur: null } : { cle: compteId, infos: null, erreur: r.error });
    });
    return () => {
      annule = true;
    };
  }, [compteId]);

  if (!compteId) return null;
  if (!lu || lu.cle !== compteId) return { chargement: true, infos: null, erreur: null };
  return { chargement: false, infos: lu.infos, erreur: lu.erreur };
}
