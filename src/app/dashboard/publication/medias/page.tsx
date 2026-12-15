import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { exigerModulePage, lireMediatheque } from "../donnees";
import { Mediatheque } from "./Mediatheque";

// Bibliothèque de médias du module de publication.
export default async function MediathequePage() {
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  await exigerModulePage(supabase, user.id);
  const medias = await lireMediatheque(supabase, user.id);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/publication" className="text-sm text-texte-secondaire hover:text-encre">
          ← Publications
        </Link>
        <h1 className="mt-1 font-display text-2xl font-semibold text-encre">Médiathèque</h1>
        <p className="mt-1 max-w-2xl text-sm text-texte-secondaire">
          Les vraies photos et vidéos de votre entreprise, rangées par étiquettes pour les retrouver vite dans vos publications.
        </p>
      </div>
      <Mediatheque medias={medias} />
    </div>
  );
}
