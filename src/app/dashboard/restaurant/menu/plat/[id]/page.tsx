import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { chargerEtablissement, chargerMenu } from "../../../donnees";
import { FichePlat } from "./FichePlat";

// Fiche d'un plat (ou nouveau plat : /plat/nouveau?categorie=…).
export default async function PlatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; categorie?: string }> }) {
  const [{ id }, { e, categorie }] = await Promise.all([params, searchParams]);
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { courant } = await chargerEtablissement(supabase, user.id, e);
  const menu = await chargerMenu(supabase, user.id, courant);
  const produit = id === "nouveau" ? null : menu.produits.find((p) => p.id === id);
  if (id !== "nouveau" && !produit) notFound();
  if (menu.categories.length === 0) notFound();
  // Menu importé de la caisse : les plats se créent dans la caisse.
  if (!produit && menu.source === "hubrise") notFound();
  return <FichePlat key={courant.id} menu={menu} produit={produit ?? null} categorieInitiale={categorie} />;
}
