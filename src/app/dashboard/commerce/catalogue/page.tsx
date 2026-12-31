import { FileUp, Package, Plus } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien, EnTetePage, Onglets, PageVide } from "@/components/ui";
import { jourBoutique, lireRayons, listerProduits, urlsPhotos } from "@/lib/commerce/catalogue";
import { lireFiltre, PAR_PAGE } from "@/lib/commerce/catalogue-commun";
import { chargerBoutique } from "../donnees";
import { FiltresProduits, SelecteurBoutique } from "../commun";
import { Pagination } from "../Pagination";
import { BoutonExport } from "./BoutonExport";
import { ListeProduits } from "./ListeProduits";
import { Rayons } from "./Rayons";

type Params = { vue?: string; e?: string; q?: string; rayon?: string; filtre?: string; page?: string };

// Commerce → Catalogue : produits (recherche, rayon, état, page) et rayons.
export default async function CataloguePage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { boutiques, courante, suffixe } = await chargerBoutique(supabase, user.id, sp.e);
  const vue = sp.vue === "rayons" ? "rayons" : "produits";
  const filtre = lireFiltre(sp.filtre);
  const q = (sp.q ?? "").slice(0, 100);
  const rayon = sp.rayon ?? "";
  const page = Math.max(1, Math.floor(Number(sp.page) || 1));
  const [rayons, { produits, total }] = await Promise.all([lireRayons(supabase, user.id, courante.id), listerProduits(supabase, user.id, courante.id, { recherche: q, rayon, filtre, page, parPage: vue === "rayons" ? 1 : PAR_PAGE })]);
  const photos = await urlsPhotos(supabase, produits.flatMap((p) => p.photos.slice(0, 1).map((f) => f.chemin)), "vignette");
  const base = "/dashboard/commerce/catalogue";
  const filtree = !!q || !!rayon || filtre !== "tous";
  const lien = (n: number) => `${base}?${new URLSearchParams({ ...(q ? { q } : {}), ...(rayon ? { rayon } : {}), ...(filtre !== "tous" ? { filtre } : {}), page: String(n) })}${suffixe}`;
  const ajouter = (
    <BoutonLien href={`${base}/produit/nouveau?e=${courante.id}`} icone={<Plus className="h-4 w-4" aria-hidden="true" />}>
      Ajouter un produit
    </BoutonLien>
  );
  const importer = (
    <BoutonLien href={`${base}/import?e=${courante.id}`} variante="secondaire" icone={<FileUp className="h-4 w-4" aria-hidden="true" />}>
      Importer
    </BoutonLien>
  );
  const vide = total === 0 && !filtree && vue === "produits";
  return (
    <div key={courante.id} className="mx-auto max-w-6xl">
      <EnTetePage
        titre="Catalogue"
        description="Vos produits, leurs variantes et leurs prix. L'assistant s'appuie sur ce catalogue pour prendre les commandes de vos clients."
        actions={
          vide ? undefined : (
            <>
              <BoutonExport boutiqueId={courante.id} />
              {importer}
              {ajouter}
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Onglets
          label="Sections du catalogue"
          actif={vue}
          onglets={[
            { id: "produits", label: "Produits", href: `${base}?vue=produits${suffixe}` },
            { id: "rayons", label: `Rayons (${rayons.length})`, href: `${base}?vue=rayons${suffixe}` },
          ]}
        />
        <SelecteurBoutique boutiques={boutiques} courante={courante.id} chemin={`${base}?vue=${vue}`} />
      </div>
      {vue === "rayons" ? (
        <Rayons rayons={rayons} boutiqueId={courante.id} suffixe={suffixe} />
      ) : vide ? (
        <PageVide
          icone={<Package className="h-5 w-5" aria-hidden="true" />}
          titre="Votre catalogue est vide"
          aide="Ajoutez vos produits un par un, ou importez votre fichier Excel ou CSV : vous vérifiez tout avant d'enregistrer."
          action={
            <>
              {importer}
              {ajouter}
            </>
          }
        />
      ) : (
        <>
          <FiltresProduits key={`${q}|${rayon}|${filtre}`} base={`${base}?vue=produits${suffixe}`} q={q} rayon={rayon} filtre={filtre} rayons={rayons} />
          {produits.length === 0 ? (
            <PageVide titre="Aucun produit trouvé" aide="Essayez un autre mot ou retirez un filtre." action={<BoutonLien href={`${base}?vue=produits${suffixe}`} variante="secondaire">Tout afficher</BoutonLien>} />
          ) : (
            <>
              <p className="mb-2 text-sm text-texte-secondaire">{`${total.toLocaleString("fr-FR")} produit${total > 1 ? "s" : ""}`}</p>
              <ListeProduits produits={produits} photos={photos} rayons={rayons} devise={courante.devise} jour={jourBoutique(courante)} boutiqueId={courante.id} />
              <Pagination page={page} parPage={PAR_PAGE} total={total} lien={lien} />
            </>
          )}
        </>
      )}
    </div>
  );
}
