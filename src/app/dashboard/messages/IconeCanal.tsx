import { Camera, MessageCircle, MessagesSquare, MessageSquareQuote } from "lucide-react";
import type { CanalBoite } from "@/lib/canaux/boite";

// Icône d'un canal du sous-menu, dans une pastille sobre (sans logo de marque).
const ICONES = { whatsapp: MessageCircle, messenger: MessagesSquare, instagram: Camera, commentaires: MessageSquareQuote };
const COULEURS: Record<CanalBoite, string> = {
  whatsapp: "bg-succes text-white",
  messenger: "bg-nuit text-white",
  instagram: "bg-encre text-white",
  commentaires: "bg-texte-secondaire text-white",
};

export function IconeCanal({ canal, taille = "normale", libelle }: { canal: CanalBoite; taille?: "petite" | "normale"; libelle?: string }) {
  const Icone = ICONES[canal];
  const dim = taille === "petite" ? "h-5 w-5" : "h-6 w-6";
  return (
    <span className={`inline-flex ${dim} shrink-0 items-center justify-center rounded-full ${COULEURS[canal]}`} title={libelle}>
      <Icone className={taille === "petite" ? "h-3 w-3" : "h-3.5 w-3.5"} strokeWidth={2.2} aria-hidden="true" />
      {libelle && <span className="sr-only">{libelle}</span>}
    </span>
  );
}
