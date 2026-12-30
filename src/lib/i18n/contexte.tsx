"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { traduire, type Langue, type Variables } from "./langue";

// Langue de l'interface côté navigateur (fournie par les layouts).
const ContexteLangue = createContext<Langue>("fr");

export function FournisseurLangue({ langue, children }: { langue: Langue; children: ReactNode }) {
  return <ContexteLangue.Provider value={langue}>{children}</ContexteLangue.Provider>;
}

export function useLangue(): Langue {
  return useContext(ContexteLangue);
}

// t("Boîte de réception") → « Inbox » en anglais.
export function useT() {
  const langue = useContext(ContexteLangue);
  return useCallback((texte: string, vars?: Variables) => traduire(langue, texte, vars), [langue]);
}
