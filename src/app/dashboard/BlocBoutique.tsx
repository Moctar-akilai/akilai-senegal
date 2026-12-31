import Link from "next/link";
import { ShoppingBag, Store } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BarrePause } from "@/components/commandes/BarrePause";
import { BoutonLien, Carte, Compteur, PageVide } from "@/components/ui";
import { formaterPrix, type Devise } from "@/lib/commandes/prix-commun";
import { numeroCourt } from "@/lib/restaurant/commandes-commun";
import { localVersUtc, utcVersLocal } from "@/lib/fuseau";
import { EnTeteBloc, quand } from "./AccueilClassique";

// Accueil, module Commerce : commandes à accepter, ventes du jour,
// raccourcis. Requêtes filtrées par gestionnaire_id.

const VENTES = ["nouvelle", "acceptee", "en_preparation", "prete", "en_livraison", "terminee"];

export async function donneesBoutique(supabase: SupabaseClient, g: string, fuseau: string, maintenant: Date) {
  const debut = (localVersUtc(utcVersLocal(maintenant, fuseau).date, "00:00", fuseau) ?? maintenant).toISOString();
  const commandes = () => supabase.from("restaurant_commandes");
  const [{ data: nouvelles, count: aAccepter }, { count: aPreparer }, { data: jour }, { data: boutiques }] = await Promise.all([
    commandes().select("id, etablissement_id, numero, total, devise, mode, nom_client, created_at", { count: "exact" }).eq("gestionnaire_id", g).eq("metier", "commerce").eq("statut", "nouvelle").order("created_at").limit(5),
    commandes().select("id", { count: "exact", head: true }).eq("gestionnaire_id", g).eq("metier", "commerce").in("statut", ["acceptee", "en_preparation"]),
    commandes().select("total, devise").eq("gestionnaire_id", g).eq("metier", "commerce").in("statut", VENTES).gte("created_at", debut).limit(2000),
    supabase.from("restaurant_etablissements").select("id, nom, devise, commandes_actives, fuseau_horaire, pause_jusqu_au").eq("gestionnaire_id", g).eq("metier", "commerce").order("position"),
  ]);
  const totaux = new Map<Devise, number>();
  for (const c of (jour ?? []) as { total: number; devise: Devise }[]) totaux.set(c.devise, (totaux.get(c.devise) ?? 0) + Number(c.total));
  const liste = (boutiques ?? []) as { id: string; devise: Devise; nom: string; commandes_actives: boolean; fuseau_horaire: string; pause_jusqu_au: string | null }[];
  return {
    boutiques: liste.map((b) => ({ id: b.id, nom: b.nom, fuseau: b.fuseau_horaire, actives: b.commandes_actives, pauseJusqua: b.pause_jusqu_au })),
    nouvelles: (nouvelles ?? []) as { id: string; etablissement_id: string; numero: number; total: number; devise: Devise; mode: string; nom_client: string | null; created_at: string }[],
    aAccepter: aAccepter ?? 0,
    aPreparer: aPreparer ?? 0,
    chiffre: [...totaux].map(([d, n]) => formaterPrix(n, d)).join(" · ") || formaterPrix(0, liste[0]?.devise ?? "XOF"),
    active: liste.some((b) => b.commandes_actives),
  };
}

export function BlocBoutique({ donnees: d, fuseau, maintenant }: { donnees: Awaited<ReturnType<typeof donneesBoutique>>; fuseau: string; maintenant: Date }) {
  return (
    <section aria-labelledby="titre-boutique" className="space-y-4">
      <h2 id="titre-boutique" className="flex items-center gap-2 font-display text-lg font-semibold text-encre">
        <Store className="h-5 w-5 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" /> Boutique
      </h2>
      <BarrePause metier="commerce" fuseau={fuseau} etablissements={d.boutiques} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
        <Carte padding={false} className="min-w-0">
          <EnTeteBloc
            titre={
              <span className="flex items-center gap-2">
                Commandes à accepter <Compteur valeur={d.aAccepter} />
              </span>
            }
            lien={{ href: "/dashboard/commerce/commandes", label: "Écran Commandes" }}
          />
          {d.nouvelles.length ? (
            <ul className="divide-y divide-bordure">
              {d.nouvelles.map((c) => (
                <li key={c.id}>
                  <Link href={`/dashboard/commerce/commandes?e=${c.etablissement_id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brume sm:px-5">
                    <span className="flex h-9 w-12 shrink-0 items-center justify-center rounded-md bg-attention-pastel font-display text-sm font-semibold text-attention-pastel-texte">{numeroCourt(c.numero)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-encre">{c.nom_client || "Client"}</span>
                      <span className="block truncate text-sm text-texte-secondaire">
                        {c.mode === "livraison" ? "Livraison" : "Retrait en boutique"} · {formaterPrix(Number(c.total), c.devise)}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-texte-secondaire">{quand(c.created_at, fuseau, maintenant)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <PageVide className="m-4 border-0 py-8 sm:m-5" icone={<ShoppingBag className="h-5 w-5" strokeWidth={1.75} />} titre="Aucune commande en attente" aide="Les nouvelles commandes prises par votre assistant s'afficheront ici." />
          )}
        </Carte>
        <Carte>
          <p className="mb-3 font-display text-base font-semibold text-encre">{d.active ? "Raccourcis" : "Ouvrir la boutique"}</p>
          {!d.active && <p className="mb-3 text-sm text-texte-secondaire">Ajoutez vos articles, puis activez la prise de commande dans les réglages.</p>}
          <div className="flex flex-wrap gap-2">
            <BoutonLien href="/dashboard/commerce/catalogue" taille="petit" variante="secondaire">
              Catalogue
            </BoutonLien>
            <BoutonLien href="/dashboard/commerce/stock?filtre=stock_bas" taille="petit" variante="secondaire">
              Stock bas
            </BoutonLien>
            <BoutonLien href="/dashboard/commerce/reglages?vue=commandes" taille="petit" variante="secondaire">
              Réglages
            </BoutonLien>
          </div>
        </Carte>
      </div>
    </section>
  );
}
