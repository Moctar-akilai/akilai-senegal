"use client";

import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, List } from "lucide-react";
import { Carte, EnTeteCarte, PageVide } from "@/components/ui";
import { legendeProduit, lignesListeCategories, lignesListeProduits, LIMITES_LISTE_WHATSAPP } from "@/lib/restaurant/menu-commun";
import type { MenuClient } from "../donnees";

type Ecran = { type: "categories" } | { type: "produits"; categorieId: string } | { type: "fiche"; produitId: string; categorieId: string };

// Mise en forme WhatsApp minimale : *gras*.
function texteWhatsApp(t: string): ReactNode[] {
  return t.split("\n").map((ligne, i) => (
    <span key={i} className="block">
      {ligne.split(/(\*[^*]+\*)/g).map((m, j) => (m.startsWith("*") && m.endsWith("*") ? <strong key={j}>{m.slice(1, -1)}</strong> : m))}
    </span>
  ));
}

function Bulle({ children, entrante = true }: { children: ReactNode; entrante?: boolean }) {
  return (
    <div className={`mb-2 flex ${entrante ? "justify-start" : "justify-end"}`}>
      <div className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-[13px] leading-snug text-[#111b21] shadow-sm ${entrante ? "rounded-tl-none bg-white" : "rounded-tr-none bg-[#d9fdd3]"}`}>{children}</div>
    </div>
  );
}

// Aperçu « comme le client le verra » sur WhatsApp : message liste des
// catégories, liste des plats d'une catégorie, fiche d'un plat (photo et
// légende). Purement visuel : rien n'est envoyé (la commande arrive en R1-b).
export function ApercuMenuWhatsApp({ menu }: { menu: MenuClient }) {
  const e = menu.etablissement;
  const [ecran, setEcran] = useState<Ecran>({ type: "categories" });
  const categories = lignesListeCategories(menu.categories, menu.produits);

  if (categories.length === 0) {
    return <PageVide icone={<List className="h-6 w-6" aria-hidden="true" />} titre="Rien à afficher pour l'instant" aide="L'aperçu montre les plats en vente. Ajoutez des plats à votre menu pour le voir comme vos clients." />;
  }

  const categorie = ecran.type !== "categories" ? menu.categories.find((c) => c.id === ecran.categorieId) : null;
  const produit = ecran.type === "fiche" ? menu.produits.find((p) => p.id === ecran.produitId) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <Carte>
        <EnTeteCarte titre="Comment vos clients verront le menu" description="Sur WhatsApp, le menu s'affiche en listes à choisir : d'abord les catégories, puis les plats, puis la fiche du plat avec sa photo." />
        <ol className="mt-4 space-y-3 text-sm">
          {[
            { n: 1, titre: "Les catégories", aide: `Une liste de ${LIMITES_LISTE_WHATSAPP.lignes} lignes au plus, noms coupés à ${LIMITES_LISTE_WHATSAPP.titre} caractères.`, actif: ecran.type === "categories", aller: () => setEcran({ type: "categories" }) },
            { n: 2, titre: categorie ? `Les plats : ${categorie.nom}` : "Les plats d'une catégorie", aide: "Nom, prix et début de description de chaque plat en vente.", actif: ecran.type === "produits", aller: categorie ? () => setEcran({ type: "produits", categorieId: categorie.id }) : undefined },
            { n: 3, titre: produit ? `La fiche : ${produit.nom}` : "La fiche d'un plat", aide: "Photo carrée, prix, options et allergènes.", actif: ecran.type === "fiche", aller: undefined },
          ].map((etape) => (
            <li key={etape.n}>
              <button
                type="button"
                disabled={!etape.aller}
                onClick={etape.aller}
                className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left ${etape.actif ? "border-encre bg-brume" : "border-bordure"} disabled:cursor-default`}
              >
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${etape.actif ? "bg-encre text-white" : "bg-brume text-encre"}`}>{etape.n}</span>
                <span>
                  <span className="block font-medium text-encre">{etape.titre}</span>
                  <span className="block text-xs text-texte-secondaire">{etape.aide}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-xs text-texte-secondaire">Touchez une ligne dans le téléphone pour avancer. Les plats en rupture ou masqués n&apos;apparaissent pas.</p>
      </Carte>

      <div className="mx-auto w-full max-w-[320px] rounded-[2.25rem] border-[10px] border-nuit bg-nuit shadow-[var(--shadow-carte)]" aria-label="Aperçu sur un téléphone">
        <div className="overflow-hidden rounded-[1.6rem] bg-[#efeae2]">
          <div className="flex items-center gap-2 bg-[#075e54] px-3 py-2.5 text-white">
            <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/20 text-xs font-semibold" aria-hidden="true">
              {e.nom.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 truncate text-sm font-medium">{e.nom}</span>
          </div>
          <div className="h-[520px] overflow-y-auto px-2 py-3">
            <Bulle entrante={false}>Bonjour, je voudrais voir le menu</Bulle>
            <Bulle>
              <p>Voici notre menu. Choisissez une catégorie :</p>
              <div className="mt-1.5 flex items-center justify-center gap-1.5 border-t border-[#e9edef] pt-1.5 text-[13px] font-medium text-[#008069]">
                <List className="h-3.5 w-3.5" aria-hidden="true" /> Voir le menu
              </div>
            </Bulle>
            {ecran.type === "categories" && (
              <div className="mx-1 rounded-xl bg-white shadow-sm">
                <p className="border-b border-[#e9edef] px-3 py-2 text-center text-xs font-semibold text-[#111b21]">Menu</p>
                <ul>
                  {categories.map((c) => (
                    <li key={c.id}>
                      <button type="button" onClick={() => setEcran({ type: "produits", categorieId: c.id })} className="flex w-full items-center gap-2 border-b border-[#f0f2f5] px-3 py-2 text-left last:border-0 hover:bg-[#f5f6f6]">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] text-[#111b21]">{c.titre}</span>
                          <span className="block text-[11px] text-[#667781]">
                            {c.nb} plat{c.nb > 1 ? "s" : ""}
                          </span>
                        </span>
                        <span className="h-4 w-4 rounded-full border-2 border-[#8696a0]" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {ecran.type !== "categories" && categorie && (
              <>
                <Bulle entrante={false}>{categorie.nom}</Bulle>
                {ecran.type === "produits" ? (
                  <div className="mx-1 rounded-xl bg-white shadow-sm">
                    <p className="border-b border-[#e9edef] px-3 py-2 text-center text-xs font-semibold text-[#111b21]">{categorie.nom}</p>
                    <ul>
                      {lignesListeProduits(categorie.id, menu.produits, e.devise).map((p) => (
                        <li key={p.id}>
                          <button type="button" onClick={() => setEcran({ type: "fiche", produitId: p.id, categorieId: categorie.id })} className="flex w-full items-center gap-2 border-b border-[#f0f2f5] px-3 py-2 text-left last:border-0 hover:bg-[#f5f6f6]">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13px] text-[#111b21]">{p.titre}</span>
                              <span className="block text-[11px] leading-snug text-[#667781]">{p.description}</span>
                            </span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-[#8696a0]" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  produit && (
                    <>
                      <Bulle entrante={false}>{produit.nom}</Bulle>
                      <Bulle>
                        {produit.photo_chemin && menu.photos[produit.photo_chemin] && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={menu.photos[produit.photo_chemin]} alt="" className="-mx-1 -mt-0.5 mb-1.5 aspect-square w-[calc(100%+0.5rem)] max-w-none rounded-md object-cover" />
                        )}
                        {texteWhatsApp(legendeProduit(produit, e.devise, menu.groupes))}
                      </Bulle>
                    </>
                  )
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
