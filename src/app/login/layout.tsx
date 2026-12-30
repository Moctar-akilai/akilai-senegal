import { cookies } from "next/headers";
import { COOKIE_LANGUE, lireLangue } from "@/lib/i18n/langue";
import { FournisseurLangue } from "@/lib/i18n/contexte";

// Langue choisie sur cet appareil (sélecteur de la page de connexion).
export default async function LayoutConnexion({ children }: { children: React.ReactNode }) {
  const langue = lireLangue((await cookies()).get(COOKIE_LANGUE)?.value);
  return (
    <FournisseurLangue langue={langue}>
      <div lang={langue} className="contents">
        {children}
      </div>
    </FournisseurLangue>
  );
}
