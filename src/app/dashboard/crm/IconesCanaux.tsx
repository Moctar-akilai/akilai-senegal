import { IconeCanal } from "../messages/IconeCanal";
import { LIBELLE_CANAL_CONTACT, type CanalContact } from "@/lib/crm/contacts-commun";

// Canaux d'un contact : pastilles sobres (Facebook = commentaires de Page).
export function IconesCanaux({ canaux }: { canaux: CanalContact[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {canaux.map((c) => (
        <IconeCanal key={c} canal={c === "facebook" ? "commentaires" : c} taille="petite" libelle={LIBELLE_CANAL_CONTACT[c]} />
      ))}
    </span>
  );
}
