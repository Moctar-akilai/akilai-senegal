import Link from "next/link";
import { Images } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { utcVersLocal } from "@/lib/fuseau";
import { titrePublication, type Publication } from "@/lib/publication/publications";
import type { Reseau, StatutPublication } from "@/lib/canaux/publication/types";
import { exigerModulePage } from "./donnees";
import { BandeauSimulation } from "./BandeauSimulation";
import { Calendrier, type PublicationCalendrier } from "./Calendrier";
import { ReglageValidation } from "./ReglageValidation";

// Calendrier des publications (module 2).
export default async function PublicationsPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const { vue } = await searchParams;
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const reglages = await exigerModulePage(supabase, user.id);

  const depuis = ilYaJours(120);
  const [{ data: publications }, { data: versions }, { count: aValider }] = await Promise.all([
    supabase
      .from("publications")
      .select("id, titre, texte_commun, theme, statut, prevue_le")
      .eq("gestionnaire_id", user.id)
      .or(`prevue_le.is.null,prevue_le.gte.${depuis}`)
      .order("prevue_le", { ascending: true })
      .limit(500),
    supabase.from("publication_versions").select("publication_id, reseau, statut").eq("gestionnaire_id", user.id).gte("created_at", ilYaJours(365)),
    supabase.from("publications").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id).eq("statut", "a_valider"),
  ]);

  const parPublication = new Map<string, { reseau: Reseau; statut: StatutPublication }[]>();
  for (const v of (versions ?? []) as { publication_id: string; reseau: Reseau; statut: StatutPublication }[]) {
    (parPublication.get(v.publication_id) ?? parPublication.set(v.publication_id, []).get(v.publication_id)!).push({ reseau: v.reseau, statut: v.statut });
  }
  const liste: PublicationCalendrier[] = ((publications ?? []) as Pick<Publication, "id" | "titre" | "texte_commun" | "theme" | "statut" | "prevue_le">[]).map((p) => ({
    id: p.id,
    titre: titrePublication(p),
    theme: p.theme,
    statut: p.statut,
    prevueLe: p.prevue_le,
    reseaux: parPublication.get(p.id) ?? [],
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold text-encre">Publications</h1>
          <p className="mt-1 max-w-2xl text-sm text-texte-secondaire">
            Préparez vos publications pour Facebook, Instagram, TikTok, LinkedIn et YouTube, faites-les valider, et AkilAI les publie à l&apos;heure prévue.
          </p>
        </div>
        <Link href="/dashboard/publication/medias" className="inline-flex items-center gap-2 text-sm font-medium text-encre underline">
          <Images className="h-4 w-4" aria-hidden="true" /> Médiathèque
        </Link>
      </div>

      {reglages.simulation && <BandeauSimulation />}
      {(aValider ?? 0) > 0 && (
        <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
          {aValider} publication{(aValider ?? 0) > 1 ? "s attendent" : " attend"} votre validation.
        </p>
      )}

      <Calendrier
        publications={liste}
        fuseau={reglages.fuseau}
        aujourdhui={utcVersLocal(new Date(), reglages.fuseau).date}
        vueDemandee={vue === "mois" || vue === "semaine" || vue === "liste" ? vue : null}
      />

      <ReglageValidation actif={reglages.validationRequise} />
    </div>
  );
}

// Hors du composant : la règle de pureté de React refuse Date.now() pendant le rendu.
function ilYaJours(jours: number) {
  return new Date(Date.now() - jours * 86_400_000).toISOString();
}
