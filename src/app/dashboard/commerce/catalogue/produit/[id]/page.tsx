import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien } from "@/components/ui";
import { jourBoutique, lireProduit, lireRayons, urlsPhotos } from "@/lib/commerce/catalogue";
import { chargerBoutique } from "../../../donnees";
import { FicheProduit } from "./FicheProduit";
import { PhotosProduit } from "./PhotosProduit";

// Fiche d'un produit (ou « nouveau »).
export default async function ProduitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string }> }) {
  const [{ id }, { e }] = await Promise.all([params, searchParams]);
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { courante } = await chargerBoutique(supabase, user.id, e);
  const [rayons, produit] = await Promise.all([lireRayons(supabase, user.id, courante.id), id === "nouveau" ? null : lireProduit(supabase, user.id, courante.id, id)]);
  if (id !== "nouveau" && !produit) notFound();
  const urls = produit ? await urlsPhotos(supabase, produit.photos.map((p) => p.chemin), "grande") : {};
  const retour = `/dashboard/commerce/catalogue?e=${courante.id}`;
  return (
    <div key={`${courante.id}-${id}`} className="mx-auto max-w-5xl">
      <BoutonLien href={retour} variante="discret" taille="petit" className="mb-4" icone={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}>
        Catalogue
      </BoutonLien>
      <FicheProduit
        produit={produit}
        rayons={rayons}
        devise={courante.devise}
        jour={jourBoutique(courante)}
        boutiqueId={courante.id}
        retour={retour}
        photos={produit && <PhotosProduit produitId={produit.id} initiales={produit.photos.map((p) => ({ ...p, url: urls[p.chemin] ?? null }))} valeurs={produit.axes.flatMap((a) => a.valeurs)} />}
      />
    </div>
  );
}
