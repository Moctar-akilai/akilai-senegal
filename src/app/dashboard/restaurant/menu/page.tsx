import { FileUp, Plus } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien, EnTetePage, Onglets } from "@/components/ui";
import { chargerEtablissement, chargerMenu } from "../donnees";
import { SelecteurEtablissement } from "./commun";
import { ListePlats } from "./ListePlats";
import { GroupesOptions } from "./GroupesOptions";
import { ListeFormules } from "./ListeFormules";
import { ApercuMenuWhatsApp } from "./ApercuMenuWhatsApp";

const VUES = ["plats", "options", "formules", "apercu"] as const;
type Vue = (typeof VUES)[number];

// Restaurant → Menu : plats par catégorie, groupes d'options, formules et
// aperçu sur WhatsApp. Un menu par établissement (?e=).
export default async function MenuPage({ searchParams }: { searchParams: Promise<{ vue?: string; e?: string }> }) {
  const { vue: vueBrute, e } = await searchParams;
  const vue: Vue = (VUES as readonly string[]).includes(vueBrute ?? "") ? (vueBrute as Vue) : "plats";
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { etablissements, courant } = await chargerEtablissement(supabase, user.id, e);
  const menu = await chargerMenu(supabase, user.id, courant);
  const suffixe = etablissements.length > 1 ? `&e=${courant.id}` : "";
  const premiereCategorie = [...menu.categories].sort((a, b) => a.position - b.position)[0]?.id;

  return (
    <div key={courant.id} className="mx-auto max-w-6xl">
      <EnTetePage
        titre="Menu"
        description="Vos plats, leurs options et vos formules. L'assistant s'appuiera sur ce menu pour prendre les commandes de vos clients."
        actions={
          menu.source === "hubrise" ? undefined : <>
            <BoutonLien href={`/dashboard/restaurant/menu/import?e=${courant.id}`} variante="secondaire" icone={<FileUp className="h-4 w-4" aria-hidden="true" />}>
              Importer un menu
            </BoutonLien>
            {menu.categories.length > 0 && (
              <BoutonLien
                href={`/dashboard/restaurant/menu/plat/nouveau?e=${courant.id}${premiereCategorie ? `&categorie=${premiereCategorie}` : ""}`}
                icone={<Plus className="h-4 w-4" aria-hidden="true" />}
              >
                Ajouter un plat
              </BoutonLien>
            )}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Onglets
          label="Sections du menu"
          actif={vue}
          onglets={[
            { id: "plats", label: `Plats (${menu.produits.length})`, href: `/dashboard/restaurant/menu?vue=plats${suffixe}` },
            { id: "options", label: `Options (${menu.groupes.length})`, href: `/dashboard/restaurant/menu?vue=options${suffixe}` },
            { id: "formules", label: `Formules (${menu.formules.length})`, href: `/dashboard/restaurant/menu?vue=formules${suffixe}` },
            { id: "apercu", label: "Aperçu WhatsApp", href: `/dashboard/restaurant/menu?vue=apercu${suffixe}` },
          ]}
        />
        <SelecteurEtablissement etablissements={etablissements} courant={courant.id} chemin={`/dashboard/restaurant/menu?vue=${vue}`} />
      </div>
      {vue === "plats" && <ListePlats menu={menu} />}
      {vue === "options" && <GroupesOptions menu={menu} />}
      {vue === "formules" && <ListeFormules menu={menu} />}
      {vue === "apercu" && <ApercuMenuWhatsApp menu={menu} />}
    </div>
  );
}
