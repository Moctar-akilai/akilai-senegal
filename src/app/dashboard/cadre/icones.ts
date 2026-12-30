import { House, MessageCircle, Users, SquarePen, Megaphone, Bot, ClipboardList, Calendar, ChartColumn, Plug, Settings, UtensilsCrossed, ShoppingBag, type LucideIcon } from "lucide-react";

// Icônes des rubriques du menu (noms utilisés dans navigation.ts).
export const ICONES_RUBRIQUES: Record<string, LucideIcon> = { House, MessageCircle, Users, SquarePen, Megaphone, Bot, ClipboardList, Calendar, ChartColumn, Plug, Settings, UtensilsCrossed, ShoppingBag };

export function iconeRubrique(nom: string): LucideIcon {
  return ICONES_RUBRIQUES[nom] ?? House;
}
