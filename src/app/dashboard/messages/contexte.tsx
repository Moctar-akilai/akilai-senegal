"use client";

import { createContext, useContext } from "react";
import type { ReponseRapide } from "@/lib/boite/reponses-rapides-commun";

// Réponses rapides du compte, disponibles dans toutes les zones de saisie.
export const ContexteReponsesRapides = createContext<ReponseRapide[]>([]);
export const useReponsesRapides = () => useContext(ContexteReponsesRapides);
