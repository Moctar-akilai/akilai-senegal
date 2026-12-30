import { Boxes } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien, EnTetePage, Onglets, PageVide } from "@/components/ui";
import { lireMouvements, lireRayons, listerProduits, urlsPhotos } from "@/lib/commerce/catalogue";
import { LIBELLE_MOUVEMENT, lireFiltre } from "@/lib/commerce/catalogue-commun";
import { chargerBoutique } from "../donnees";
import { FiltresProduits, SelecteurBoutique } from "../commun";
import { Pagination } from "../Pagination";
import { ListeStock } from "./ListeStock";

type Params = { vue?: string; e?: string; q?: string; rayon?: string; filtre?: string; page?: string };
const PAR_PAGE = 25;

// Commerce → Stock : pièces disponibles par variante, corrections et historique.
export default async function StockPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { boutiques, courante, suffixe } = await chargerBoutique(supabase, user.id, sp.e);
  const base = "/dashboard/commerce/stock";
  const vue = sp.vue === "mouvements" ? "mouvements" : "stock";
  return (
    <div key={courante.id} className="mx-auto max-w-5xl">
      <EnTetePage titre="Stock" description="Pièces disponibles par variante. Chaque changement est gardé dans l'historique." />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Onglets
          label="Sections du stock"
          actif={vue}
          onglets={[
            { id: "stock", label: "Stock", href: `${base}?vue=stock${suffixe}` },
            { id: "mouvements", label: "Historique", href: `${base}?vue=mouvements${suffixe}` },
          ]}
        />
        <SelecteurBoutique boutiques={boutiques} courante={courante.id} chemin={`${base}?vue=${vue}`} />
      </div>
      {vue === "mouvements" ? <Historique boutiqueId={courante.id} gestionnaireId={user.id} fuseau={courante.fuseau_horaire} /> : <Stock sp={sp} boutiqueId={courante.id} gestionnaireId={user.id} suffixe={suffixe} />}
    </div>
  );
}

async function Stock({ sp, boutiqueId, gestionnaireId, suffixe }: { sp: Params; boutiqueId: string; gestionnaireId: string; suffixe: string }) {
  const supabase = createServiceClient();
  const filtre = lireFiltre(sp.filtre);
  const q = (sp.q ?? "").slice(0, 100);
  const rayon = sp.rayon ?? "";
  const page = Math.max(1, Math.floor(Number(sp.page) || 1));
  const [rayons, { produits, total }] = await Promise.all([lireRayons(supabase, gestionnaireId, boutiqueId), listerProduits(supabase, gestionnaireId, boutiqueId, { recherche: q, rayon, filtre, page, parPage: PAR_PAGE })]);
  const photos = await urlsPhotos(supabase, produits.flatMap((p) => p.photos.slice(0, 1).map((f) => f.chemin)), "vignette");
  const base = "/dashboard/commerce/stock";
  if (!total && !q && !rayon && filtre === "tous") {
    return <PageVide icone={<Boxes className="h-5 w-5" aria-hidden="true" />} titre="Aucun produit" aide="Le stock se remplit avec vos produits, ajoutés un par un ou importés." action={<BoutonLien href={`/dashboard/commerce/catalogue?e=${boutiqueId}`}>Aller au catalogue</BoutonLien>} />;
  }
  return (
    <>
      <FiltresProduits key={`${q}|${rayon}|${filtre}`} base={`${base}?vue=stock${suffixe}`} q={q} rayon={rayon} filtre={filtre} rayons={rayons} />
      {produits.length === 0 ? <PageVide titre="Aucun produit trouvé" aide="Essayez un autre mot ou retirez un filtre." /> : <ListeStock produits={produits} photos={photos} boutiqueId={boutiqueId} />}
      <Pagination page={page} parPage={PAR_PAGE} total={total} lien={(n) => `${base}?${new URLSearchParams({ ...(q ? { q } : {}), ...(rayon ? { rayon } : {}), ...(filtre !== "tous" ? { filtre } : {}), page: String(n) })}${suffixe}`} />
    </>
  );
}

async function Historique({ boutiqueId, gestionnaireId, fuseau }: { boutiqueId: string; gestionnaireId: string; fuseau: string }) {
  const mouvements = await lireMouvements(createServiceClient(), gestionnaireId, boutiqueId);
  if (!mouvements.length) return <PageVide titre="Aucun mouvement" aide="Les entrées, sorties, inventaires et ventes apparaîtront ici." />;
  return (
    <>
      <p className="mb-2 text-sm text-texte-secondaire">{mouvements.length === 100 ? "Les 100 derniers mouvements" : `${mouvements.length} mouvement${mouvements.length > 1 ? "s" : ""}`}</p>
      <ul className="divide-y divide-bordure rounded-lg border border-bordure bg-carte">
        {mouvements.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-encre">{m.libelle}</span>
              <span className="block text-xs text-texte-secondaire">
                {[LIBELLE_MOUVEMENT[m.type] ?? m.type, new Date(m.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: fuseau }), m.motif].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className={`block text-sm font-semibold ${m.delta < 0 ? "text-erreur-pastel-texte" : "text-succes-pastel-texte"}`}>{`${m.delta > 0 ? "+" : "−"}${Math.abs(m.delta).toLocaleString("fr-FR")}`}</span>
              <span className="text-xs text-texte-secondaire">{`reste ${m.stock_apres.toLocaleString("fr-FR")}`}</span>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
